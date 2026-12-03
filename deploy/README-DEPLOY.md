# Deploying the ClearKit site

The site is fully static (`dist/`). Where it lives is controlled by **two build-time
environment variables**. No code edits are needed to move it.

| Variable    | Meaning                                                        | Default                                   |
| ----------- | -------------------------------------------------------------- | ----------------------------------------- |
| `SITE_URL`  | Absolute public URL of the site root, **including** any sub-path | `https://diegoficti4.github.io/clearkit` |
| `BASE_PATH` | URL path the files are served from                             | `/clearkit/`                              |

They drive every internal link, asset URL, canonical URL, `og:url`, JSON-LD URL,
`sitemap.xml` and `robots.txt`. Static values (support email, Gumroad / Chrome Web
Store / WordPress.org URLs, prices, page titles) live in `site.config.json`.

> Rule of thumb: `SITE_URL` must end with the same path as `BASE_PATH`.
> `https://diegoficti4.github.io/clearkit` ↔ `/clearkit/`, `https://clearkit.app` ↔ `/`.

## Local commands

```bash
npm install
npm run dev            # dev server (http://localhost:5173/clearkit/)
npm test               # unit tests + build + verify (/clearkit/) + build + verify (BASE_PATH=/)
npm run build          # typecheck + production build into dist/
npm run verify         # check dist/: 12 pages, titles, canonicals, placeholders, links, sitemap, robots
npm run preview        # serve dist/ locally
```

Build for a custom domain locally:

```bash
SITE_URL=https://clearkit.app BASE_PATH=/ npm run build
SITE_URL=https://clearkit.app BASE_PATH=/ npm run verify
```

Node.js 22.18+ is required (the verify script imports `src/config.ts` with Node's
built-in TypeScript support).

---

## Option A: GitHub Pages (temporary URL)

Serves at `https://diegoficti4.github.io/clearkit/` from a repository named `clearkit`.

1. Copy `deploy/github-pages.yml` to `.github/workflows/github-pages.yml` in the repo.
2. If the site is not in `apps/clearkit-site/`, set the repository variable
   `APP_DIR` (e.g. `.` when `package.json` is at the repo root).
3. GitHub → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Push to `main` (or run the workflow manually). The workflow runs unit tests,
   builds, verifies the build, and deploys `dist/`.

Defaults already match this URL, so no variables are needed.

**Note on robots.txt:** crawlers only read `robots.txt` at a domain root, so on a
project page (`…github.io/clearkit/robots.txt`) it is informational. Submit
`https://diegoficti4.github.io/clearkit/sitemap.xml` in Google Search Console instead.
Both start working automatically once you move to a custom domain.

## Option B: Cloudflare Pages (custom domain)

1. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git**,
   and pick the repository.
2. Build settings:
   - **Framework preset:** None
   - **Root directory:** `apps/clearkit-site` (or `/` if the site is the repo root)
   - **Build command:** `npm ci && npm run build && npm run verify`
   - **Build output directory:** `dist`
3. Environment variables (Production, and Preview if you like):
   - `SITE_URL` = `https://clearkit.app` (your domain, no trailing slash)
   - `BASE_PATH` = `/`
   - `NODE_VERSION` = `24`
4. Deploy, then **Custom domains → Set up a custom domain** and follow the DNS steps.

Cloudflare serves `gridmint/index.html` for `/gridmint/` automatically, so all
directory-style URLs work as-is.

### Moving from GitHub Pages to the custom domain

1. Deploy to Cloudflare Pages as above.
2. On GitHub Pages, either disable Pages or keep it running briefly; every page's
   canonical URL on the new build points to the custom domain, so search engines
   consolidate there.
3. Update the URL in the Chrome Web Store listing (privacy policy link:
   `https://<domain>/gridmint/privacy/`), the WordPress.org plugin readme and the
   Gumroad product pages.
4. Submit `https://<domain>/sitemap.xml` in Google Search Console.

## Before going live: values to replace

These are configured in `site.config.json`:

- `supportEmail`: currently the placeholder `support@clearkit.example`.
- `gridmint.chromeStoreUrl` and `stockledger.wpOrgUrl` point to store home pages
  until the listings are published; replace them with the exact listing URLs.
