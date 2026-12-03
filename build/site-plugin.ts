/**
 * Vite plugin that turns the thin page files in `pages/` into complete SEO pages:
 *  - injects <head> (title, description, canonical, OpenGraph, Twitter, JSON-LD)
 *  - injects the shared header and footer
 *  - resolves {{tokens}} (base path, config values) and fails the build on unknown ones
 *  - emits sitemap.xml and robots.txt for the active SITE_URL + BASE_PATH
 */
import path from 'node:path';
import type { Plugin } from 'vite';
import { absoluteUrl, siteConfig, type DeployTarget, type PageConfig } from '../src/config.ts';

const MARKERS = ['<!--ck:head-->', '<!--ck:header-->', '<!--ck:footer-->'] as const;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

export function routeFromFile(pagesDir: string, file: string): string {
  const rel = toPosix(path.relative(pagesDir, file));
  if (!rel.endsWith('index.html')) throw new Error(`Pages must be index.html files: ${rel}`);
  return rel.slice(0, -'index.html'.length);
}

function lookup(key: string, values: Record<string, unknown>): string | undefined {
  let cur: unknown = values;
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object' || !(part in cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === 'string' || typeof cur === 'number' ? String(cur) : undefined;
}

/** Replace {{key}} tokens. Unknown tokens throw so nothing unresolved ships. */
export function replaceTokens(html: string, values: Record<string, unknown>, where: string): string {
  return html.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, key: string) => {
    const value = lookup(key, values);
    if (value === undefined) throw new Error(`Unknown template token {{${key}}} in ${where}`);
    return value;
  });
}

function jsonLd(page: PageConfig, target: DeployTarget): object | null {
  const url = absoluteUrl(target, page.route);
  const org = {
    '@type': 'Organization',
    name: siteConfig.brand,
    url: absoluteUrl(target, ''),
    email: siteConfig.supportEmail,
  };
  const gridmint = {
    '@type': 'SoftwareApplication',
    name: siteConfig.gridmint.name,
    applicationCategory: 'BrowserApplication',
    operatingSystem: 'Chrome, Edge, Brave (Chromium browsers)',
    description:
      'Chrome extension that exports any HTML table or ARIA data grid to CSV, TSV, Markdown or Excel, 100% locally in the browser. Unlimited free CSV rows, zero telemetry.',
    url: absoluteUrl(target, 'gridmint/'),
    publisher: org,
    offers: [
      { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: siteConfig.gridmint.priceCurrency },
      {
        '@type': 'Offer',
        name: 'Pro (one-time)',
        price: siteConfig.gridmint.priceAmount,
        priceCurrency: siteConfig.gridmint.priceCurrency,
        url: siteConfig.gridmint.gumroadUrl,
      },
    ],
  };
  const stockledger = {
    '@type': 'SoftwareApplication',
    name: siteConfig.stockledger.name,
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'WooCommerce plugin',
    operatingSystem: 'WordPress 6.x with WooCommerce',
    description:
      'WooCommerce spreadsheet bulk editor for SKUs, prices, sale prices and stock with atomic snapshots and 1-click guaranteed undo. HPOS native, no product caps.',
    url: absoluteUrl(target, 'stockledger/'),
    publisher: org,
    offers: [
      { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: siteConfig.stockledger.priceCurrency },
      {
        '@type': 'Offer',
        name: 'Pro (yearly)',
        price: siteConfig.stockledger.priceAmount,
        priceCurrency: siteConfig.stockledger.priceCurrency,
        url: siteConfig.stockledger.gumroadUrl,
      },
    ],
  };
  const csvTool = {
    '@type': 'SoftwareApplication',
    name: 'ClearKit CSV to XLSX Converter',
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Any modern web browser',
    description: 'Free in-browser CSV/TSV cleaner and Excel .xlsx converter. Files never leave your device.',
    url,
    publisher: org,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };

  switch (page.schema) {
    case 'home':
      return { '@context': 'https://schema.org', '@graph': [org, gridmint, stockledger] };
    case 'gridmint':
      return { '@context': 'https://schema.org', ...gridmint };
    case 'stockledger':
      return { '@context': 'https://schema.org', ...stockledger };
    case 'csvTool':
      return { '@context': 'https://schema.org', ...csvTool };
    default:
      return null;
  }
}

function renderHead(page: PageConfig, target: DeployTarget, srcRel: string): string {
  const url = absoluteUrl(target, page.route);
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const ld = jsonLd(page, target);
  const ldTag = ld
    ? `\n    <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`
    : '';
  return `<meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${url}" />
    <meta name="robots" content="index, follow" />
    <meta name="theme-color" content="#0b5d4b" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${escapeHtml(siteConfig.brand)}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:locale" content="en_US" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <link rel="icon" type="image/svg+xml" href="${target.basePath}favicon.svg" />
    <link rel="stylesheet" href="${srcRel}/styles.css" />${ldTag}`;
}

const NAV: Array<{ route: string; label: string }> = [
  { route: 'gridmint/', label: 'GridMint' },
  { route: 'stockledger/', label: 'StockLedger' },
  { route: 'tools/csv-to-xlsx/', label: 'CSV → XLSX' },
  { route: 'refunds/', label: 'Refunds' },
];

function renderHeader(route: string, base: string): string {
  const links = NAV.map(({ route: r, label }) => {
    const current = route.startsWith(r) ? ' aria-current="page"' : '';
    return `<li><a href="${base}${r}"${current}>${label}</a></li>`;
  }).join('');
  return `<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <div class="container header-inner">
    <a class="brand" href="${base}" aria-label="ClearKit home">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#0b5d4b"/><path d="M9 16.5l4.5 4.5L23 11" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span>ClearKit</span>
    </a>
    <nav aria-label="Primary"><ul class="nav-list">${links}</ul></nav>
  </div>
</header>`;
}

function renderFooter(base: string): string {
  const year = new Date().getUTCFullYear();
  return `<footer class="site-footer">
  <div class="container footer-grid">
    <div>
      <p class="brand footer-brand">ClearKit</p>
      <p class="muted">Zero telemetry · No hidden billing traps · Local-first &amp; reversible.</p>
      <p class="muted"><a href="mailto:${siteConfig.supportEmail}">${siteConfig.supportEmail}</a></p>
    </div>
    <div>
      <p class="footer-heading">GridMint</p>
      <ul>
        <li><a href="${base}gridmint/">Overview</a></li>
        <li><a href="${base}gridmint/table-capture-alternative/">Table Capture alternative</a></li>
        <li><a href="${base}gridmint/export-html-table-to-excel/">Export HTML table to Excel</a></li>
        <li><a href="${base}gridmint/privacy/">Privacy policy</a></li>
      </ul>
    </div>
    <div>
      <p class="footer-heading">StockLedger</p>
      <ul>
        <li><a href="${base}stockledger/">Overview</a></li>
        <li><a href="${base}stockledger/bear-bulk-editor-alternative/">BEAR Bulk Editor alternative</a></li>
        <li><a href="${base}stockledger/woocommerce-bulk-sale-revert/">Bulk sale &amp; revert guide</a></li>
        <li><a href="${base}stockledger/privacy/">Privacy policy</a></li>
      </ul>
    </div>
    <div>
      <p class="footer-heading">Company</p>
      <ul>
        <li><a href="${base}tools/csv-to-xlsx/">Free CSV → XLSX tool</a></li>
        <li><a href="${base}terms/">Terms of Service</a></li>
        <li><a href="${base}refunds/">Refund policy</a></li>
      </ul>
    </div>
  </div>
  <div class="container footer-legal">
    <p class="muted small">© ${year} ClearKit. GridMint and StockLedger are independent products and are not affiliated with or endorsed by Google, Chrome, Automattic, WordPress or WooCommerce. All trademarks belong to their respective owners.</p>
  </div>
</footer>`;
}

export interface ClearkitSiteOptions {
  pagesDir: string;
  srcDir: string;
  target: DeployTarget;
}

export function clearkitSite({ pagesDir, srcDir, target }: ClearkitSiteOptions): Plugin {
  const pagesByRoute = new Map(siteConfig.pages.map((p) => [p.route, p]));
  return {
    name: 'clearkit-site',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const route = routeFromFile(pagesDir, ctx.filename);
        const page = pagesByRoute.get(route);
        if (!page) throw new Error(`No entry in site.config.json pages for route "${route}" (${ctx.filename})`);
        for (const marker of MARKERS) {
          if (!html.includes(marker)) throw new Error(`Missing ${marker} in ${ctx.filename}`);
        }
        const base = target.basePath;
        // src/ sits outside the Vite root: the build resolves it relative to the page,
        // the dev server only serves it through its /@fs/ route.
        const srcRel = ctx.server
          ? `/@fs${toPosix(srcDir)}`
          : toPosix(path.relative(path.dirname(ctx.filename), srcDir));
        const values = {
          ...siteConfig,
          base,
          siteUrl: target.siteUrl,
          src: srcRel,
          year: String(new Date().getUTCFullYear()),
        };
        // Tokens in page bodies are resolved first; injected partials are already final.
        const body = replaceTokens(html, values, ctx.filename);
        return body
          .replace('<!--ck:head-->', renderHead(page, target, srcRel))
          .replace('<!--ck:header-->', renderHeader(route, base))
          .replace('<!--ck:footer-->', renderFooter(base));
      },
    },
    generateBundle() {
      const urls = siteConfig.pages
        .map(
          (p) =>
            `  <url>\n    <loc>${absoluteUrl(target, p.route)}</loc>\n    <lastmod>${siteConfig.lastUpdated}</lastmod>\n    <priority>${p.priority}</priority>\n  </url>`,
        )
        .join('\n');
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nAllow: /\n\nSitemap: ${absoluteUrl(target, 'sitemap.xml')}\n`,
      });
    },
  };
}
