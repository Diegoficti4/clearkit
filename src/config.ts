/**
 * Single source of truth for site-wide settings.
 *
 * Static values live in `site.config.json`. The deploy target is chosen at build
 * time through two env vars, so moving from the temporary GitHub Pages URL to a
 * custom domain needs no code edits:
 *
 *   SITE_URL   absolute public URL of the site root, *including* any sub-path
 *              (default "https://diegoficti4.github.io/clearkit")
 *   BASE_PATH  URL path the site is served from (default "/clearkit/")
 *
 * Custom domain example: SITE_URL=https://clearkit.app BASE_PATH=/
 */
import raw from '../site.config.json' with { type: 'json' };

export type SchemaKind = 'home' | 'gridmint' | 'stockledger' | 'csvTool' | null;

export interface PageConfig {
  /** Route relative to the site root, '' for home, otherwise ending in '/'. */
  route: string;
  title: string;
  description: string;
  schema: SchemaKind;
  priority: string;
}

export interface ProductBase {
  name: string;
  gumroadUrl: string;
  price: string;
  priceAmount: string;
  priceCurrency: string;
}

export interface SiteConfig {
  brand: string;
  tagline: string;
  defaultSiteUrl: string;
  defaultBasePath: string;
  supportEmail: string;
  lastUpdated: string;
  gridmint: ProductBase & { chromeStoreUrl: string };
  stockledger: ProductBase & { wpOrgUrl: string };
  pages: PageConfig[];
}

export const siteConfig = raw as SiteConfig;

export interface DeployTarget {
  /** Absolute URL without trailing slash, e.g. https://diegoficti4.github.io/clearkit */
  siteUrl: string;
  /** Always starts and ends with '/', e.g. /clearkit/ or / */
  basePath: string;
}

export function normalizeBasePath(value: string): string {
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}/` : '/';
}

export function normalizeSiteUrl(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`SITE_URL must be http(s), got "${value}"`);
  }
  return url.href.replace(/\/+$/, '');
}

export function resolveDeployTarget(env: Record<string, string | undefined>): DeployTarget {
  return {
    siteUrl: normalizeSiteUrl(env.SITE_URL || siteConfig.defaultSiteUrl),
    basePath: normalizeBasePath(env.BASE_PATH || siteConfig.defaultBasePath),
  };
}

/** Absolute canonical URL for a route ('' or 'a/b/'). */
export function absoluteUrl(target: DeployTarget, route: string): string {
  return `${target.siteUrl}/${route}`;
}
