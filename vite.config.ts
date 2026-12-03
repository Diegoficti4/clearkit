import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { clearkitSite } from './build/site-plugin.ts';
import { resolveDeployTarget, siteConfig } from './src/config.ts';

const projectDir = path.dirname(fileURLToPath(import.meta.url));
const pagesDir = path.join(projectDir, 'pages');
const srcDir = path.join(projectDir, 'src');
const target = resolveDeployTarget(process.env);

export default defineConfig({
  root: pagesDir,
  base: target.basePath,
  publicDir: path.join(pagesDir, 'public'),
  plugins: [clearkitSite({ pagesDir, srcDir, target })],
  build: {
    outDir: path.join(projectDir, process.env.OUT_DIR || 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: Object.fromEntries(
        siteConfig.pages.map((p) => [p.route.replace(/\/$/, '') || 'home', path.join(pagesDir, p.route, 'index.html')]),
      ),
    },
  },
});
