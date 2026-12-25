#!/usr/bin/env node
/**
 * Regenerates the three bitmap files the site ships. Run it only when the thesis line,
 * the colours, the fonts or favicon.svg change:
 *
 *   node scripts/make-images.mjs
 *
 *   assets/og.png          1200 x 630 link-preview card (Open Graph / Twitter)
 *   apple-touch-icon.png   180 x 180 home-screen icon
 *   favicon.ico            16, 32 and 48 px, for browsers that ignore favicon.svg
 *
 * This is the one script that needs a browser: it draws with the site's own fonts through
 * Playwright (https://playwright.dev). The site itself still has no dependencies and no build
 * step; the generated files are committed.
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadPlaywright() {
  const bases = [import.meta.url];
  try {
    bases.push(`${execSync('npm root -g', { encoding: 'utf8' }).trim()}/`);
  } catch {
    // no global npm root; the local lookup is the only one left
  }
  for (const base of bases) {
    try {
      return createRequire(base)('playwright');
    } catch {
      // try the next location
    }
  }
  console.error('Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium');
  process.exit(1);
}

// Colours and marks match index.html (light theme).
const PAPER = '#edf1e8';
const BAND = '#e0e8d9';
const INK = '#14201a';
const MUTED = '#4b5b51';
const RED = '#b3261e';

const card = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>card</title>
<style>
@font-face{font-family:"Besley";src:url(assets/fonts/besley.woff2) format("woff2");font-weight:400 800}
@font-face{font-family:"Libre Franklin";src:url(assets/fonts/libre-franklin.woff2) format("woff2");font-weight:400 700}
@font-face{font-family:"AG Mono";src:url(assets/fonts/ag-mono.woff2) format("woff2");font-weight:400}
*{box-sizing:border-box;margin:0}
html,body{width:1200px;height:630px;overflow:hidden}
body{position:relative;background:${PAPER};color:${INK};font:400 22px/1.3 "Libre Franklin",sans-serif;font-synthesis:none}
.pad{position:absolute;inset:0;padding:44px 64px 0}
.mast{position:relative;display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:14px}
.mast::after{content:"";position:absolute;left:0;right:0;bottom:0;height:7px;border-top:4px solid ${INK};border-bottom:1px solid ${INK}}
.name{font:700 34px/1.1 "Besley",serif;letter-spacing:-.01em}
.desc{margin-top:2px;color:${MUTED}}
.mono{font:400 17px/1.4 "AG Mono",monospace;font-feature-settings:"ss04";letter-spacing:.075em;text-transform:uppercase}
.url{font-size:19px}
.top{display:flex;justify-content:space-between;align-items:flex-end;margin-top:74px}
.thesis{margin-left:-2px;font:700 114px/.94 "Besley",serif;letter-spacing:-.03em}
.thesis span{display:block;white-space:nowrap}
.neq{display:grid;row-gap:8px;margin-bottom:14px;color:${RED};font-size:16px}
.neq svg{display:block;width:112px;height:112px}
.bar{position:absolute;left:0;right:0;bottom:0;height:86px;display:grid;grid-template-columns:150px 1fr auto;column-gap:40px;align-items:center;padding:0 64px;background:${BAND};color:${MUTED}}
</style></head>
<body>
<div class="pad">
  <div class="mast">
    <div><p class="name">Ariel German</p><p class="desc">Engineer. Operator. Photographer.</p></div>
    <p class="mono url">arielgerman.com</p>
  </div>
  <div class="top">
    <p class="thesis"><span>What\u2019s actually</span><span>broken here?</span></p>
    <p class="mono neq"><span>Expected</span>
      <svg viewBox="0 0 64 64"><path d="M5 19h54v9H5zM5 36h54v9H5z" fill="currentColor"/><path d="M20.5 61 43.5 3" fill="none" stroke="currentColor" stroke-width="9"/></svg>
      <span>Actual</span></p>
  </div>
</div>
<div class="mono bar"><span>Posted</span><span>Entry</span><span>Memo</span></div>
</body></html>`;

// Home-screen icons are masked by the operating system, so the touch icon is a full-bleed
// square (no rounded corners of its own) with a little more margin around the mark.
const touchIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${PAPER}"/><g transform="translate(16 16) scale(.82) translate(-16 -16)"><path d="M5 10h22v4.5H5zM5 17.5h22V22H5z" fill="${INK}"/><path d="M11.5 28.5 20.5 3.5" fill="none" stroke="${RED}" stroke-width="4.5"/></g></svg>`;
const favicon = readFileSync(join(root, 'favicon.svg'), 'utf8');

// An .ico file is a small directory followed by the images; PNG-encoded entries are valid.
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.png)]);
}

const { chromium } = loadPlaywright();
const { address, close } = await startServer(root, 0, { quiet: true });
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ deviceScaleFactor: 1, javaScriptEnabled: false });
  // Drawing needs nothing but the local fonts.
  await context.route('**/*', (route) => (route.request().url().startsWith(`${address}/`) ? route.fallback() : route.abort()));
  const page = await context.newPage();

  // Serve the card from the site's own origin so the relative font URLs resolve.
  await page.route('**/__card', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: card }));
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto(`${address}/__card`);
  await page.evaluate(() => document.fonts.ready);
  const missing = await page.evaluate(() => [...document.fonts].filter((face) => face.status !== 'loaded').map((face) => face.family));
  if (missing.length) throw new Error(`fonts did not load: ${missing.join(', ')}`);
  writeFileSync(join(root, 'assets/og.png'), await page.screenshot({ type: 'png' }));

  async function drawSvg(svg, size, transparent) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    return page.screenshot({ type: 'png', omitBackground: transparent });
  }
  writeFileSync(join(root, 'apple-touch-icon.png'), await drawSvg(touchIcon, 180, false));
  const sizes = [16, 32, 48];
  const pngs = [];
  for (const size of sizes) pngs.push({ size, png: await drawSvg(favicon, size, true) });
  writeFileSync(join(root, 'favicon.ico'), ico(pngs));

  console.log('wrote assets/og.png, apple-touch-icon.png, favicon.ico');
} finally {
  await browser.close();
  await close();
}
