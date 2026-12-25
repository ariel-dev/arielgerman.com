# Working in this repository

This is Ariel German's personal site: one static page, deliberately small.
The whole site is `index.html` (markup plus one inline `<style>` block) and a self-contained `404.html`. There is no build step:
what is committed is what is served.

## Rules that keep it fast and secure

1. **No JavaScript.** Not inline, not external, not "just a small one". Interactions are HTML and CSS.
   The only `<script>` allowed is the JSON-LD data block.
2. **Nothing from other origins.** No CDNs, hosted fonts, analytics, embeds, iframes or forms.
   Fonts and images are files in this repository.
3. **Relative paths only** (`assets/...`, never `/assets/...`), so the site also works from a sub-path.
4. **No `style="..."` attributes**, also not on inline SVG. The Content-Security-Policy blocks them.
5. **After any CSS change run `node scripts/check.mjs --fix`.** It recomputes the sha256 of the
   `<style>` block inside the Content-Security-Policy `<meta>` tag. A stale hash means an unstyled page.
6. **Run `node scripts/check.mjs` before every commit.** CI runs the same script. It enforces the
   rules above, the page-weight budgets, and that every link and file reference resolves.
7. **Never change a font file in place.** Hosts that read `_headers` cache fonts for a year. Give a changed
   font a new file name; update `index.html`, `scripts/make-images.mjs` and `assets/fonts/LICENSE.txt`.
8. **Everything committed is published**, including this file. No notes, screenshots or scratch files.
9. Every `<img>` needs `alt`, `width` and `height`; lazy-load anything below the first screen.

## Content rules

- Facts on the page were checked against Ariel's own records. Do not add or sharpen claims
  (titles, dates, employers, numbers, tools) without Ariel's say-so.
- No location, no contact details, no education, no names of unreleased projects unless Ariel
  asks for them.
- Voice: first person, plain, specific. No superlatives.

## Commands

```sh
node scripts/serve.mjs          # preview at http://127.0.0.1:4173 with the headers from _headers
node scripts/check.mjs          # verify
node scripts/check.mjs --fix    # refresh the CSP style hash, then verify
node scripts/make-images.mjs    # redraw og.png and the icons after changing the headline, colours or favicon.svg (needs Playwright)
```
