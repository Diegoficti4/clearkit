import { describe, expect, it } from 'vitest';
import { absoluteUrl, normalizeBasePath, resolveDeployTarget, siteConfig } from '../src/config.ts';
import { replaceTokens, routeFromFile } from '../build/site-plugin.ts';
import { escapeXml } from '../src/lib/xlsx.ts';

describe('deploy target', () => {
  it('uses GitHub Pages defaults', () => {
    expect(resolveDeployTarget({})).toEqual({
      siteUrl: 'https://diegoficti4.github.io/clearkit',
      basePath: '/clearkit/',
    });
  });

  it('switches to a custom domain from env vars alone', () => {
    const target = resolveDeployTarget({ SITE_URL: 'https://clearkit.app/', BASE_PATH: '/' });
    expect(target).toEqual({ siteUrl: 'https://clearkit.app', basePath: '/' });
    expect(absoluteUrl(target, 'gridmint/privacy/')).toBe('https://clearkit.app/gridmint/privacy/');
    expect(absoluteUrl(target, '')).toBe('https://clearkit.app/');
  });

  it('normalizes base paths', () => {
    expect(normalizeBasePath('clearkit')).toBe('/clearkit/');
    expect(normalizeBasePath('//a/b//')).toBe('/a/b/');
    expect(normalizeBasePath('')).toBe('/');
  });

  it('rejects non-http SITE_URL', () => {
    expect(() => resolveDeployTarget({ SITE_URL: 'ftp://x.example' })).toThrow();
  });

  it('lists the 12 required pages with unique routes', () => {
    const routes = siteConfig.pages.map((p) => p.route);
    expect(new Set(routes).size).toBe(12);
    expect(routes).toContain('tools/csv-to-xlsx/');
  });
});

describe('template tokens', () => {
  const values = { base: '/clearkit/', gridmint: { price: '$19 one-time' } };

  it('replaces known tokens, including nested keys', () => {
    expect(replaceTokens('<a href="{{base}}gridmint/">{{ gridmint.price }}</a>', values, 'x')).toBe(
      '<a href="/clearkit/gridmint/">$19 one-time</a>',
    );
  });

  it('fails the build on unknown tokens', () => {
    expect(() => replaceTokens('{{gridmint.nope}}', values, 'page.html')).toThrow(/Unknown template token/);
  });

  it('maps page files to routes', () => {
    expect(routeFromFile('/p', '/p/index.html')).toBe('');
    expect(routeFromFile('/p', '/p/gridmint/privacy/index.html')).toBe('gridmint/privacy/');
    expect(() => routeFromFile('/p', '/p/about.html')).toThrow();
  });
});

describe('escapeXml', () => {
  it('drops unpaired surrogates but keeps valid astral characters', () => {
    expect(escapeXml('ok\uD800x😀')).toBe('okx😀');
  });
});
