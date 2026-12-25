#!/usr/bin/env node
/**
 * Zero-dependency preview server.
 *
 *   node scripts/serve.mjs [dir] [port]
 *
 * It serves static files the way the production host does and applies the
 * rules in `_headers`, so a local preview carries the same security headers
 * as the deployed site. It binds to loopback only.
 */
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/** Parse a Netlify / Cloudflare Pages style `_headers` file into [{ test, headers }]. */
export function parseHeadersFile(text) {
  const rules = [];
  let current = null;
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (/^\s/.test(raw)) {
      const i = raw.indexOf(':');
      if (current && i > 0) current.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]);
      continue;
    }
    const pattern = raw.trim();
    const source = pattern
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    current = { pattern, test: new RegExp(`^${source}$`), headers: [] };
    rules.push(current);
  }
  return rules;
}

export async function startServer(dir = '.', port = 4173, { quiet = false } = {}) {
  const root = resolve(dir);
  const headersPath = join(root, '_headers');
  const rules = existsSync(headersPath) ? parseHeadersFile(readFileSync(headersPath, 'utf8')) : [];

  const server = createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    }

    // Answer only to local names, so a web page cannot reach this server through DNS tricks.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host ?? '')) return send(421, 'Misdirected Request');

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return send(400, 'Bad Request');
    }

    const headers = {};
    for (const rule of rules) {
      if (rule.test.test(pathname)) for (const [k, v] of rule.headers) headers[k] = v;
    }

    let file = resolve(join(root, pathname));
    // Never serve anything outside the site root.
    if (file !== root && !file.startsWith(root + sep)) return send(403, 'Forbidden', headers);

    try {
      // .git, .env and other dot-files are never part of the site.
      if (/(^|[\\/])\./.test(pathname)) throw new Error('hidden');
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      // A symbolic link must not lead out of the site root either.
      if (!(await realpath(file)).startsWith((await realpath(root)) + sep)) throw new Error('outside');
      const body = await readFile(file);
      send(200, body, { ...headers, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    } catch {
      const notFound = join(root, '404.html');
      const body = existsSync(notFound) ? await readFile(notFound) : 'Not Found';
      send(404, body, { ...headers, 'Content-Type': 'text/html; charset=utf-8' });
    }
  });

  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ok);
  });
  const address = `http://127.0.0.1:${server.address().port}`;
  if (!quiet) console.log(`Serving ${root} at ${address}`);
  return { server, address, close: () => new Promise((done) => server.close(done)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir = '.', port = process.env.PORT ?? '4173'] = process.argv.slice(2);
  startServer(dir, Number(port)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
