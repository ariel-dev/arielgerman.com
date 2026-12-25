# arielgerman.com

Ariel German's personal site. One static page, built to be fast and hard to break.

- **No JavaScript, no cookies, no trackers, no third-party requests.**
- The whole site is `index.html`: markup plus one inline stylesheet. Fonts are self-hosted.
- No build step and no dependencies. What is committed is what is served.

## Layout

| Path | What it is |
| --- | --- |
| `index.html` | The site. |
| `404.html` | Not-found page (self-contained, no assets). |
| `assets/fonts/` | Subsetted `woff2` fonts and their licence. |
| `assets/og.png` | Preview image for links shared on social and chat apps. |
| `favicon.svg`, `favicon.ico`, `apple-touch-icon.png` | Icons. |
| `robots.txt`, `sitemap.xml` | For crawlers. |
| `_headers` | Security and caching headers for hosts that support the file (Cloudflare Pages, Netlify). |
| `scripts/check.mjs` | Guardrails: security policy, budgets, broken references. CI runs it on every push. |
| `scripts/serve.mjs` | Local preview that applies `_headers`. |
| `CLAUDE.md` | The same rules, written for coding agents. |

## Working on it

```sh
node scripts/serve.mjs          # preview at http://127.0.0.1:4173
node scripts/check.mjs          # verify before committing
node scripts/check.mjs --fix    # after editing CSS: refresh the CSP hash, then verify
```

Editing text needs nothing else. Editing CSS needs `--fix` afterwards, because the page's
Content-Security-Policy only allows the exact stylesheet whose hash it lists.

## Security model

| Threat | What stops it |
| --- | --- |
| Script injection (XSS) | There is no JavaScript to hijack, and the policy `default-src 'none'` refuses any script, inline or external. |
| A compromised CDN, font host or analytics vendor | Nothing is loaded from another origin. `scripts/check.mjs` fails the build if that changes. |
| Injected or tampered styles | Only the stylesheet matching the sha256 in the policy is applied; `style` attributes are refused. |
| Form and `<base>` hijacking | `form-action 'none'`, `base-uri 'none'`, and the page has no forms. |
| Server-side bugs | There is no server-side code. The old PHP contact form is gone. |
| Clickjacking, MIME sniffing, downgrade to HTTP | `frame-ancestors 'none'`, `X-Frame-Options`, `X-Content-Type-Options`, `Strict-Transport-Security` in `_headers` (see hosting note below). |
| Tracking and data leaks | No cookies, no storage, no beacons, and no contact details in the markup. |
| A malicious GitHub Action | CI has read-only permissions and its one action is pinned to a commit SHA. |

## Performance budget

Enforced by `scripts/check.mjs`:

- `index.html`, stylesheet included, at most 30 kB gzipped
- all fonts together at most 130 kB
- first load (HTML, preloaded font, any image that is not lazy-loaded) at most 220 kB
- no single image above 260 kB; every image has `width`, `height` and `alt`

The first screen is text and inline SVG, so it paints from the HTML response alone.

## Hosting

The site is plain files and works on any static host.

- **GitHub Pages** (how this repository is set up today): works as is. GitHub Pages cannot send
  custom response headers, so the protections there are the Content-Security-Policy `<meta>` tag,
  HTTPS (turn on *Enforce HTTPS* in the repository's Pages settings), and the absence of scripts.
  `.nojekyll` tells Pages to serve the files untouched.
- **Cloudflare Pages or Netlify**: connect the repository, no build command, output directory `/`.
  These hosts read `_headers`, which adds HSTS, `frame-ancestors`, `nosniff`, a referrer policy,
  a locked-down permissions policy and long-lived caching for fonts, and they serve over HTTP/3
  with Brotli. This is the faster and stricter option.

If `arielgerman.com` is pointed at GitHub Pages, add the custom domain in the repository's Pages
settings (GitHub then commits a `CNAME` file) and keep *Enforce HTTPS* on.

## Adding photographs

Put images in `assets/photos/`, sized for the web (long edge about 1600 px, AVIF or WebP with a
JPEG fallback), and reference them with relative paths, `width`, `height`, `alt` and
`loading="lazy"`. Then run `node scripts/check.mjs`.
