#!/usr/bin/env node
/**
 * Post-build verification for the static site.
 *
 * Uses the same SITE_URL / BASE_PATH / OUT_DIR env vars as the build, then checks:
 *  - every page in site.config.json exists as <route>/index.html
 *  - each page has a non-empty <title>, meta description, one correct canonical and og:url
 *  - no unresolved template placeholders survive
 *  - JSON-LD blocks parse; product pages carry a SoftwareApplication schema
 *  - every internal href/src (and #fragment) resolves to a file/id in the build
 *  - sitemap.xml lists exactly the configured pages; robots.txt points to it
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { absoluteUrl, resolveDeployTarget, siteConfig } from '../src/config.ts';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(projectDir, process.env.OUT_DIR || 'dist');
const target = resolveDeployTarget(process.env);

const errors = [];
const fail = (msg) => errors.push(msg);

const decode = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decode(m[2] ?? m[3]) : null;
}

const idCache = new Map();
function idsOf(file) {
  if (!idCache.has(file)) {
    const html = readFileSync(file, 'utf8');
    idCache.set(file, new Set([...html.matchAll(/\sid\s*=\s*"([^"]+)"/g)].map((m) => m[1])));
  }
  return idCache.get(file);
}

/** Map a URL path inside the site (already stripped of base) to a dist file. */
function resolveSitePath(rel) {
  const clean = decodeURIComponent(rel);
  const candidates = clean === '' || clean.endsWith('/') ? [path.join(clean, 'index.html')] : [clean, path.join(clean, 'index.html')];
  for (const c of candidates) {
    const full = path.join(distDir, c);
    if (!full.startsWith(distDir)) return null;
    if (existsSync(full) && statSync(full).isFile()) return full;
  }
  return null;
}

function checkLink(rawUrl, fromFile, label) {
  const url = rawUrl.trim();
  if (!url) return fail(`${label}: empty link`);
  if (/^(mailto:|tel:|data:|javascript:)/i.test(url)) {
    if (/^mailto:$/i.test(url)) fail(`${label}: empty mailto`);
    return;
  }
  const [beforeHash, fragment] = url.split('#');
  const pathPart = beforeHash.split('?')[0];

  let targetFile;
  if (pathPart === '') {
    targetFile = fromFile; // same-page fragment
  } else if (/^https?:\/\//i.test(pathPart) || pathPart.startsWith('//')) {
    const abs = pathPart.startsWith('//') ? `https:${pathPart}` : pathPart;
    if (!abs.startsWith(`${target.siteUrl}/`) && abs !== target.siteUrl) return; // external
    targetFile = resolveSitePath(abs.slice(target.siteUrl.length + 1));
  } else if (pathPart.startsWith('/')) {
    if (!pathPart.startsWith(target.basePath)) return fail(`${label}: "${url}" escapes BASE_PATH ${target.basePath}`);
    targetFile = resolveSitePath(pathPart.slice(target.basePath.length));
  } else {
    const relToDist = path.relative(distDir, path.resolve(path.dirname(fromFile), pathPart));
    targetFile = relToDist.startsWith('..') ? null : resolveSitePath(relToDist + (pathPart.endsWith('/') ? '/' : ''));
  }

  if (!targetFile) return fail(`${label}: broken internal link "${url}"`);
  if (fragment && targetFile.endsWith('.html') && !idsOf(targetFile).has(decodeURIComponent(fragment))) {
    fail(`${label}: missing #${fragment} in ${path.relative(distDir, targetFile)}`);
  }
}

if (!existsSync(distDir)) {
  console.error(`✗ ${distDir} does not exist. Run the build first.`);
  process.exit(1);
}

const PLACEHOLDER = /\{\{|\}\}|<!--\s*ck:|%(?:BASE_URL|SITE_URL|BASE_PATH|VITE_[A-Z_]+)%/;
const SCHEMA_ROUTES = new Set(siteConfig.pages.filter((p) => p.schema).map((p) => p.route));
const expectedPages = new Set();

for (const page of siteConfig.pages) {
  const rel = path.join(page.route, 'index.html');
  const file = path.join(distDir, rel);
  const label = rel;
  expectedPages.add(path.normalize(file));
  if (!existsSync(file)) {
    fail(`${label}: missing`);
    continue;
  }
  const html = readFileSync(file, 'utf8');

  const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  if (!title) fail(`${label}: missing or empty <title>`);
  else if (decode(title) !== page.title) fail(`${label}: <title> "${decode(title)}" != config "${page.title}"`);

  const description = [...html.matchAll(/<meta\s+name="description"[^>]*>/gi)].map((m) => attr(m[0], 'content'));
  if (description.length !== 1 || !description[0]) fail(`${label}: expected one non-empty meta description`);

  const expectedUrl = absoluteUrl(target, page.route);
  const canonicals = [...html.matchAll(/<link\s[^>]*rel="canonical"[^>]*>/gi)].map((m) => attr(m[0], 'href'));
  if (canonicals.length !== 1) fail(`${label}: expected exactly one canonical, found ${canonicals.length}`);
  else if (canonicals[0] !== expectedUrl) fail(`${label}: canonical ${canonicals[0]} != ${expectedUrl}`);
  const ogUrl = /<meta\s+property="og:url"[^>]*>/i.exec(html);
  if (!ogUrl || attr(ogUrl[0], 'content') !== expectedUrl) fail(`${label}: og:url mismatch`);
  for (const prop of ['og:title', 'og:description', 'og:type', 'og:site_name']) {
    if (!new RegExp(`<meta\\s+property="${prop}"\\s+content="[^"]+"`, 'i').test(html)) fail(`${label}: missing ${prop}`);
  }

  // JSON-LD legitimately ends with "}}"; it is validated by JSON.parse below instead.
  const markup = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  const placeholder = PLACEHOLDER.exec(markup);
  if (placeholder) fail(`${label}: unresolved placeholder "${placeholder[0]}"`);
  if (/\bundefined\b|\[object Object\]|\bNaN\b/.test(markup)) {
    fail(`${label}: contains "undefined" or "[object Object]"`);
  }
  if ((html.match(/<h1[\s>]/gi) ?? []).length !== 1) fail(`${label}: expected exactly one <h1>`);

  const ldBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  for (const [, json] of ldBlocks) {
    try {
      const data = JSON.parse(json);
      const types = JSON.stringify(data).match(/"@type":"SoftwareApplication"/g) ?? [];
      if (page.schema && types.length === 0) {
        fail(`${label}: JSON-LD has no SoftwareApplication`);
      }
    } catch (err) {
      fail(`${label}: invalid JSON-LD (${err.message})`);
    }
  }
  if (SCHEMA_ROUTES.has(page.route) && ldBlocks.length === 0) fail(`${label}: missing JSON-LD`);
}

// Links in every built HTML file (pages and anything else emitted).
const htmlFiles = walk(distDir).filter((f) => f.endsWith('.html'));
for (const file of htmlFiles) {
  if (!expectedPages.has(path.normalize(file))) fail(`${path.relative(distDir, file)}: HTML page not listed in site.config.json`);
  const html = readFileSync(file, 'utf8').replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  const label = path.relative(distDir, file);
  for (const m of html.matchAll(/<(a|link|script|img|source|iframe|form)\b[^>]*>/gi)) {
    const tag = m[0];
    for (const name of ['href', 'src', 'action']) {
      const value = attr(tag, name);
      if (value === null) continue;
      if (name === 'href' && /rel="canonical"/i.test(tag)) continue; // checked above
      checkLink(value, file, label);
    }
  }
}

// url(...) references inside built CSS.
for (const file of walk(distDir).filter((f) => f.endsWith('.css'))) {
  const css = readFileSync(file, 'utf8');
  for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    if (!m[1].startsWith('data:')) checkLink(m[1], file, path.relative(distDir, file));
  }
}

// sitemap.xml
const sitemapFile = path.join(distDir, 'sitemap.xml');
if (!existsSync(sitemapFile)) {
  fail('sitemap.xml: missing');
} else {
  const xml = readFileSync(sitemapFile, 'utf8');
  if (!xml.startsWith('<?xml') || !xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')) {
    fail('sitemap.xml: not a sitemap urlset');
  }
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const expected = siteConfig.pages.map((p) => absoluteUrl(target, p.route));
  if (JSON.stringify([...locs].sort()) !== JSON.stringify([...expected].sort())) {
    fail(`sitemap.xml: <loc> set differs from config.\n  got: ${locs.join(', ')}\n  want: ${expected.join(', ')}`);
  }
  for (const loc of locs) checkLink(loc, sitemapFile, 'sitemap.xml');
}

// robots.txt
const robotsFile = path.join(distDir, 'robots.txt');
if (!existsSync(robotsFile)) {
  fail('robots.txt: missing');
} else {
  const robots = readFileSync(robotsFile, 'utf8');
  const sitemapLine = `Sitemap: ${absoluteUrl(target, 'sitemap.xml')}`;
  if (!robots.includes('User-agent: *')) fail('robots.txt: missing User-agent');
  if (!robots.split('\n').includes(sitemapLine)) fail(`robots.txt: missing "${sitemapLine}"`);
}

if (!existsSync(path.join(distDir, 'favicon.svg'))) fail('favicon.svg: missing');

const summary = `${siteConfig.pages.length} pages, ${htmlFiles.length} HTML files, SITE_URL=${target.siteUrl}, BASE_PATH=${target.basePath}, dist=${path.relative(projectDir, distDir)}`;
if (errors.length) {
  console.error(`✗ Build verification failed (${errors.length} problem${errors.length === 1 ? '' : 's'}) — ${summary}`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`✓ Build verification passed — ${summary}`);
