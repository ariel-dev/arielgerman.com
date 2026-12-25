#!/usr/bin/env node
/**
 * Site guardrails. Zero dependencies.
 *
 *   node scripts/check.mjs [dir]          verify
 *   node scripts/check.mjs [dir] --fix    recompute the CSP style hashes in place, then verify
 *
 * What it enforces, for every .html file in the site root:
 *   - a Content-Security-Policy <meta> that denies by default, allows no script,
 *     and lists the sha256 of every inline <style> block (and nothing stale)
 *   - no JavaScript, no inline style attributes, no inline event handlers
 *   - nothing is loaded from another origin, and no root-absolute paths
 *     (the site must also work when served from a sub-path)
 *   - every local file reference and every #fragment resolves
 *   - images carry alt text and intrinsic dimensions
 *   - page-weight budgets hold
 * Stand-alone .svg files must be inert, and _headers must not carry a policy that
 * would block the page's own stylesheet or fonts.
 *
 * The page's opening tags are matched exactly, because a browser ignores a policy
 * <meta> that is commented out or pushed out of <head>. This is a guard against
 * mistakes, not a full HTML parser: the policy itself is what stops hostile markup.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const fix = args.includes('--fix');
const root = resolve(args.find((a) => !a.startsWith('--')) ?? '.');

const BUDGET = {
  htmlGzip: 30 * 1024, // one HTML document, CSS included
  fontsTotal: 130 * 1024, // every font file the site ships
  firstLoad: 220 * 1024, // HTML + fonts + images that are not lazy-loaded
  image: 260 * 1024, // any single image
};

const errors = [];
const warnings = [];
const notes = [];
const fail = (file, message) => errors.push(`${file}: ${message}`);
const warn = (file, message) => warnings.push(`${file}: ${message}`);

const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
const sha256 = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
};
const isExternal = (url) => /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url);
// [ \t\n] and not \s: \s also matches characters (no-break space) that end <head> in a browser.
const PROLOGUE = /^<!doctype html>[ \t\n]*<html lang="[a-z-]+">[ \t\n]*<head>[ \t\n]*<meta charset="utf-8">[ \t\n]*<meta name="viewport" content="[^"<>]*">[ \t\n]*<meta http-equiv="Content-Security-Policy" content="([^"<>&]*)">/di;
// The one policy the site uses. font-src is optional for pages without fonts.
const policy = (hashes, fonts) =>
  `default-src 'none'; style-src ${hashes.length ? [...new Set(hashes)].join(' ') : "'none'"}; img-src 'self'; ${fonts ? "font-src 'self'; " : ''}base-uri 'none'; form-action 'none'`;

// The origin the site is published at, read from index.html's canonical link.
let siteOrigin = null;

// Maps an absolute URL on the site's own origin to the file it should serve.
// Returns null when the URL belongs to another site.
function ownFile(url) {
  if (!siteOrigin) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== siteOrigin) return null;
  const path = decodeURIComponent(parsed.pathname);
  return join(root, path.endsWith('/') ? `${path}index.html` : path);
}

function localFile(fromFile, url) {
  const clean = url.split('#')[0].split('?')[0];
  if (!clean) return null;
  return resolve(dirname(join(root, fromFile)), decodeURIComponent(clean));
}

function checkHtml(file) {
  const path = join(root, file);
  let html = readFileSync(path, 'utf8');

  if (html.includes('\r')) fail(file, 'contains CR characters; use LF line endings (CSP hashes are computed on LF text)');

  // ---- the policy, and the hashes of the inline styles it allows ------------
  const start = html.match(PROLOGUE);
  if (!start) {
    fail(file, 'must begin with doctype, <html lang>, <head>, charset, viewport and the CSP <meta>, with nothing in between');
    return;
  }
  // Only a comment-free prologue precedes this point, so comments can be blanked safely here.
  // A comment that mentions <style> must not be mistaken for a stylesheet.
  const styles = [...html.matchAll(/<!--[\s\S]*?-->|<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((m) => m[1]).filter((css) => css !== undefined);
  const hashes = styles.map(sha256);
  const expected = policy(hashes, styles.some((css) => /@font-face/i.test(css)));
  if (start[1] !== expected) {
    if (fix) {
      const [from, to] = start.indices[1];
      html = html.slice(0, from) + expected + html.slice(to);
      writeFileSync(path, html);
      notes.push(`${file}: rewrote the CSP`);
    } else {
      fail(file, `CSP does not match this page; run: node scripts/check.mjs --fix\n             expected: ${expected}`);
    }
  }
  // <meta http-equiv="refresh"> could send visitors elsewhere, and no policy stops that.
  if ((html.match(/http-equiv/gi) ?? []).length !== 1) fail(file, 'http-equiv may appear only once (the CSP <meta>)');

  // ---- everything below reads the document without comments ----------------
  const doc = html.replace(/<!--[\s\S]*?-->/g, '');
  const tags = doc.match(/<[a-zA-Z][^>]*>/g) ?? [];
  const ids = new Set([...doc.matchAll(/\sid\s*=\s*"([^"]+)"/g)].map((m) => m[1]));

  if (!/^<!doctype html>/i.test(doc.trimStart())) fail(file, 'must start with <!doctype html>');
  if (!/<html\s[^>]*lang="[a-z-]+"/i.test(doc)) fail(file, '<html> needs a lang attribute');
  if ((doc.match(/<title>[^<]+<\/title>/gi) ?? []).length !== 1) fail(file, 'needs exactly one non-empty <title>');
  if (!/<meta\s+name="viewport"/i.test(doc)) fail(file, 'missing viewport meta');
  if ((doc.match(/<h1\b/gi) ?? []).length !== 1) fail(file, 'needs exactly one <h1>');
  const description = doc.match(/<meta\s+name="description"\s+content="([^"]*)"/i);
  if (!description) fail(file, 'missing meta description');
  else if (description[1].length < 50 || description[1].length > 170) warn(file, `meta description is ${description[1].length} characters (aim for 50-170)`);

  // ---- no script, no inline style, no handlers -----------------------------
  if ((doc.match(/<script\b/gi) ?? []).length !== (doc.match(/<script type="application\/ld\+json">/g) ?? []).length) fail(file, 'contains a <script> that is not a plain JSON-LD data block');
  for (const m of doc.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const type = attr(`<script${m[1]}>`, 'type');
    if (type !== 'application/ld+json' || attr(`<script${m[1]}>`, 'src')) {
      fail(file, 'contains a <script>; this site ships no JavaScript (JSON-LD data blocks are the only exception)');
    } else {
      try {
        JSON.parse(m[2]);
      } catch (e) {
        fail(file, `JSON-LD block is not valid JSON: ${e.message}`);
      }
    }
  }
  for (const tag of tags) {
    const name = tag.match(/^<([a-zA-Z0-9-]+)/)[1].toLowerCase();
    if (/[\s"'\/]style\s*=/i.test(tag)) fail(file, `inline style attribute on <${name}> (blocked by the CSP): ${tag.slice(0, 80)}`);
    if (/[\s"'\/]on[a-z]+\s*=/i.test(tag)) fail(file, `inline event handler on <${name}>: ${tag.slice(0, 80)}`);
    if (/javascript:/i.test(tag)) fail(file, `javascript: URL in <${name}>`);
    if (['iframe', 'object', 'embed', 'form', 'base'].includes(name)) fail(file, `<${name}> is not allowed`);
  }

  // ---- resource references ---------------------------------------------------
  const resources = []; // { url, lazy }
  const LOADING_RELS = /\b(stylesheet|preload|modulepreload|icon|apple-touch-icon|mask-icon|manifest|prefetch|prerender|preconnect|dns-prefetch)\b/i;
  for (const tag of tags) {
    const name = tag.match(/^<([a-zA-Z0-9-]+)/)[1].toLowerCase();
    const lazy = attr(tag, 'loading') === 'lazy';
    if (name === 'link' && LOADING_RELS.test(attr(tag, 'rel') ?? '')) {
      const rel = attr(tag, 'rel');
      if (/stylesheet/i.test(rel)) fail(file, 'external stylesheet found; CSS is inlined in a hashed <style> block');
      if (/preconnect|dns-prefetch|prefetch|prerender/i.test(rel)) fail(file, `<link rel="${rel}"> points the browser at another request; remove it`);
      resources.push({ url: attr(tag, 'href'), lazy: !/preload|stylesheet/i.test(rel) });
    }
    if (['img', 'source', 'video', 'audio', 'track', 'input'].includes(name)) {
      for (const key of ['src', 'poster']) if (attr(tag, key)) resources.push({ url: attr(tag, key), lazy });
      const srcset = attr(tag, 'srcset');
      if (srcset) for (const candidate of srcset.split(',')) resources.push({ url: candidate.trim().split(/\s+/)[0], lazy: true });
    }
    if (name === 'use' || name === 'image') {
      const href = attr(tag, 'href') ?? attr(tag, 'xlink:href');
      if (href && !href.startsWith('#')) resources.push({ url: href, lazy });
    }
    if (name === 'img') {
      if (attr(tag, 'alt') === null) fail(file, `<img> without alt: ${tag.slice(0, 80)}`);
      if (!attr(tag, 'width') || !attr(tag, 'height')) fail(file, `<img> without width/height (causes layout shift): ${tag.slice(0, 80)}`);
    }
    if (name === 'a') {
      const href = attr(tag, 'href');
      if (href === null) continue;
      if (href.startsWith('#')) {
        if (href.length > 1 && !ids.has(href.slice(1))) fail(file, `link to missing fragment ${href}`);
      } else if (/^http:\/\//i.test(href)) {
        fail(file, `insecure link ${href}; use https`);
      } else if (!isExternal(href) && !/^(mailto|tel):/i.test(href)) {
        if (href.startsWith('/')) fail(file, `root-absolute link ${href}; use a relative path`);
        const target = localFile(file, href);
        if (target && !existsSync(target)) fail(file, `link to missing file ${href}`);
      }
    }
  }
  for (const css of styles) {
    if (/@import/i.test(css)) fail(file, '@import in CSS');
    for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) resources.push({ url: m[2], lazy: !/\.woff2$/i.test(m[2]), fromCss: true });
  }

  let firstLoad = gzipSync(html, { level: 9 }).length;
  const seen = new Set();
  const preloaded = new Set(
    tags.filter((t) => /^<link\b/i.test(t) && /preload/i.test(attr(t, 'rel') ?? '')).map((t) => attr(t, 'href')),
  );
  for (const { url, lazy, fromCss } of resources) {
    if (!url) continue;
    if (isExternal(url)) {
      fail(file, `loads from another origin: ${url}`);
      continue;
    }
    if (url.startsWith('data:')) {
      fail(file, 'data: URL used as a resource (blocked by the CSP)');
      continue;
    }
    if (url.startsWith('/')) fail(file, `root-absolute resource path ${url}; use a relative path so the site works from a sub-path`);
    const target = localFile(file, url);
    if (!target || !existsSync(target)) {
      fail(file, `missing file ${url}`);
      continue;
    }
    const size = statSync(target).size;
    if (/\.(png|jpe?g|webp|avif|gif|svg)$/i.test(target) && size > BUDGET.image) fail(file, `${url} is ${kb(size)} (budget ${kb(BUDGET.image)})`);
    // Fonts in CSS download only when used; count the preloaded ones as first-load.
    const countsNow = fromCss ? preloaded.has(url) : !lazy;
    if (countsNow && !seen.has(target)) {
      seen.add(target);
      firstLoad += size;
    }
  }

  // ---- absolute URLs that point back at this site must exist in this repository --
  // Social cards and the canonical link need absolute URLs, so they escape the
  // relative-path checks above. Resolve them against the canonical origin instead.
  const canonical = tags.map((t) => (/^<link\b/i.test(t) && /\bcanonical\b/i.test(attr(t, 'rel') ?? '') ? attr(t, 'href') : null)).find(Boolean);
  if (canonical) {
    if (!/^https:\/\//i.test(canonical)) fail(file, `canonical URL must be absolute https (found ${canonical})`);
    else siteOrigin ??= new URL(canonical).origin;
  }
  for (const tag of tags) {
    if (!/^<meta\b/i.test(tag)) continue;
    const key = attr(tag, 'property') ?? attr(tag, 'name');
    if (!key || !/^(og:url|og:image|twitter:image)$/i.test(key)) continue;
    const url = attr(tag, 'content') ?? '';
    if (!/^https:\/\//i.test(url)) {
      fail(file, `${key} must be an absolute https URL (found ${url || 'nothing'})`);
      continue;
    }
    const target = ownFile(url);
    if (target === null) fail(file, `${key} points at another site: ${url}`);
    else if (!existsSync(target)) fail(file, `${key} points at ${url}, which is not in this repository`);
    else if (/image/i.test(key) && statSync(target).size > BUDGET.image) fail(file, `${url} is ${kb(statSync(target).size)} (budget ${kb(BUDGET.image)})`);
  }

  const gz = gzipSync(html, { level: 9 }).length;
  const br = brotliCompressSync(html).length;
  notes.push(`${file}: ${kb(html.length)} raw, ${kb(gz)} gzip, ${kb(br)} brotli; first load about ${kb(firstLoad)}`);
  if (gz > BUDGET.htmlGzip) fail(file, `HTML is ${kb(gz)} gzipped (budget ${kb(BUDGET.htmlGzip)})`);
  if (firstLoad > BUDGET.firstLoad) fail(file, `first load is about ${kb(firstLoad)} (budget ${kb(BUDGET.firstLoad)})`);
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

if (!existsSync(join(root, 'index.html'))) {
  console.error(`No index.html in ${root}`);
  process.exit(1);
}

// index.html first: its canonical link tells the other checks where the site lives.
const pages = walk(root).map((f) => relative(root, f)).filter((f) => f.endsWith('.html')).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b)));
for (const file of pages) checkHtml(file);

// ---- sitemap.xml and robots.txt must agree with the pages that exist ----------
if (existsSync(join(root, 'sitemap.xml'))) {
  const sitemap = readFileSync(join(root, 'sitemap.xml'), 'utf8');
  const locs = [...sitemap.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
  if (!locs.length) fail('sitemap.xml', 'lists no <loc>');
  for (const loc of locs) {
    const target = ownFile(loc);
    if (target === null) fail('sitemap.xml', `${loc} is not on ${siteOrigin ?? 'the canonical origin (index.html has no canonical link)'}`);
    else if (!existsSync(target)) fail('sitemap.xml', `${loc} is not in this repository`);
  }
}
if (existsSync(join(root, 'robots.txt'))) {
  for (const m of readFileSync(join(root, 'robots.txt'), 'utf8').matchAll(/^sitemap:\s*(\S+)/gim)) {
    const target = ownFile(m[1]);
    if (target === null || !existsSync(target)) fail('robots.txt', `Sitemap line points at ${m[1]}, which is not in this repository`);
  }
}

const all = walk(root);
const fonts = all.filter((f) => /\.(woff2?|ttf|otf)$/i.test(f));
const fontBytes = fonts.reduce((sum, f) => sum + statSync(f).size, 0);
notes.push(`fonts: ${fonts.length} file(s), ${kb(fontBytes)}`);
if (fontBytes > BUDGET.fontsTotal) fail('fonts', `${kb(fontBytes)} of fonts (budget ${kb(BUDGET.fontsTotal)})`);
for (const f of fonts) if (!/\.woff2$/i.test(f)) fail(relative(root, f), 'ship fonts as woff2 only');
for (const f of all) {
  const name = relative(root, f);
  if (/\.(js|mjs|php)$/i.test(name) && !name.startsWith('scripts/')) fail(name, 'executable code outside scripts/ would be published with the site');
  if (/\.(html?|xhtml)$/i.test(name) && !name.endsWith('.html')) fail(name, 'name pages .html so that they are checked');
  if (/\.svg$/i.test(name) && /<script|<foreignObject|<!DOCTYPE|<\?|[\s"'\/]on[a-z]+\s*=|(?:href|src)\s*=|url\(|@import|javascript:/i.test(readFileSync(f, 'utf8'))) {
    fail(name, 'svg files must be plain drawings: no script, handlers, links or external references');
  }
  if (/(^|\/)\.DS_Store$/.test(name)) fail(name, 'remove .DS_Store');
}

for (const name of ['.nojekyll', '404.html', '_headers', 'robots.txt', 'sitemap.xml', 'assets/fonts/LICENSE.txt']) {
  if (!existsSync(join(root, name))) fail(name, 'is missing');
}
// A header policy applies on top of the <meta> one, so it may only add bans that the page never needs.
if (existsSync(join(root, '_headers'))) {
  for (const m of readFileSync(join(root, '_headers'), 'utf8').matchAll(/^\s+Content-Security-Policy:(.*)$/gim)) {
    for (const part of m[1].split(';').map((p) => p.trim()).filter(Boolean)) {
      if (!/^(script-src|object-src|base-uri|form-action|frame-ancestors) 'none'$/.test(part)) fail('_headers', `Content-Security-Policy may not carry "${part}"; it would override the pages' own policy`);
    }
  }
}

for (const line of notes) console.log(`  ${line}`);
for (const line of warnings) console.log(`  warning  ${line}`);
for (const line of errors) console.log(`  FAIL     ${line}`);
console.log(errors.length ? `\n${errors.length} problem(s).` : '\nAll checks passed.');
process.exit(errors.length ? 1 : 0);
