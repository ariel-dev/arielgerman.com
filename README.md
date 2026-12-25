# arielgerman.com

Ariel German's personal site. One static page, built to be fast and hard to break.

- **No JavaScript, no cookies, no trackers, no third-party requests.**
- The whole site is `index.html`: markup plus one inline stylesheet. Fonts are self-hosted.
- No build step and no dependencies. What is committed is what is served, all of it: this file and
  `scripts/` are reachable under the site's address too, so nothing private belongs here.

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
| `scripts/make-images.mjs` | Redraws `assets/og.png` and the bitmap icons. The only script that needs Playwright. |
| `CLAUDE.md` | The same rules, written for coding agents. |

## Working on it

```sh
node scripts/serve.mjs          # preview at http://127.0.0.1:4173
node scripts/check.mjs          # verify before committing
node scripts/check.mjs --fix    # after editing CSS: refresh the CSP hash, then verify
```

Editing text needs nothing else, except that the name, descriptor and headline are also drawn into
`assets/og.png` (rerun `node scripts/make-images.mjs`), and the fonts hold only the characters an English
page needs. Editing CSS needs `--fix` afterwards, because the page's
Content-Security-Policy only allows the exact stylesheet whose hash it lists.

## Security model

| Threat | What stops it |
| --- | --- |
| Script injection (XSS) | There is no JavaScript to hijack, and the policy `default-src 'none'` refuses any script, inline or external. |
| A compromised CDN, font host or analytics vendor | Nothing is loaded from another origin. The page's own policy refuses such a load, and `scripts/check.mjs` fails in CI if one is added. |
| Injected or tampered styles | Only the stylesheet matching the sha256 in the policy is applied; `style` attributes are refused. |
| Form and `<base>` hijacking | `form-action 'none'`, `base-uri 'none'`, and the page has no forms. |
| Server-side bugs | There is no server-side code. The old PHP contact form is gone. |
| Clickjacking, MIME sniffing, downgrade to HTTP | Only on a host that reads `_headers`: `frame-ancestors 'none'`, `X-Content-Type-Options`, `Strict-Transport-Security`. GitHub Pages sends none of these. |
| Tracking and data leaks | No cookies, no storage, no beacons, and no contact details in the markup. |
| A malicious GitHub Action | CI has read-only permissions and its one action is pinned to a commit SHA. |

## Performance budget

Enforced by `scripts/check.mjs`:

- `index.html`, stylesheet included, at most 30 kB gzipped
- all fonts together at most 130 kB
- first load (HTML, preloaded fonts, any image that is not lazy-loaded) at most 220 kB
- no image used by a page above 260 kB; every image has `width`, `height` and `alt`

The first screen is text and inline SVG, so it paints from the HTML response alone.

## Hosting

The site is plain files and works on any static host.

- **GitHub Pages** (how this repository is set up today): publishes every push to `master`, whether or
  not the check passed. To make the check a gate, add a ruleset for `master` that requires the status
  check named `check`. Pages cannot send custom headers, so the protections there are the policy
  `<meta>` tag, HTTPS (turn on *Enforce HTTPS*) and the absence of scripts. `.nojekyll` tells Pages to
  serve the files untouched.
- **Cloudflare Pages or Netlify**: build command `node scripts/check.mjs` (it builds nothing; a failed
  check stops the deploy), output directory `/`. These hosts read `_headers`, which makes this the
  stricter option. Leave off features that rewrite HTML or inject analytics: the policy would block them.

The pages name their own address: the canonical link, share image, sitemap, `robots.txt` and the 404
link all say `https://arielgerman.com/`. This repository has no `CNAME` file, so before the first publish
set the custom domain in the repository's Pages settings (or at the new host). Until then, shared links
have no preview image.

## Adding photographs

The CSS for 3 to 6 photographs is already in `index.html`. Put web-sized files in `assets/photos/`
(1200 x 1500, at most 260 kB) and add one list inside `#photography`, just before the row of section names:

```html
<ul class="plates" role="list">
  <li><figure>
    <img src="assets/photos/01.jpg" width="1200" height="1500" alt="Describe the photograph" loading="lazy" decoding="async">
    <figcaption>Events</figcaption>
  </figure></li>
</ul>
```

Then run `node scripts/check.mjs`.
