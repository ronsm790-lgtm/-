import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          // Generate precache-manifest.json so Service Worker v2 caches all built JS/CSS bundles on first install
          const distBundleAssets = path.resolve(distDir, 'assets');
          if (fs.existsSync(distDir) && fs.existsSync(distBundleAssets)) {
            const urls: string[] = [];
            const walk = (dir: string, relBase: string) => {
              for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
                const full = path.join(dir, entry.name);
                const rel = `${relBase}/${entry.name}`;
                if (entry.isDirectory()) {
                  walk(full, rel);
                } else if (entry.isFile() && !rel.endsWith('/assets/app-icon.png')) {
                  if (rel.includes('/assets/aistudio/Screenshot') || rel.includes('/assets/aistudio/Picsart_')) {
                    continue;
                  }
                  const isCoreBundle = /\.(js|css|woff2?|svg)$/i.test(entry.name);
                  const isSchoolLogo = rel.endsWith('/school_logo_original_f35f0f97.jpg');
                  if (isCoreBundle || isSchoolLogo) {
                    urls.push(rel);
                  }
                }
              }
            };
            walk(distBundleAssets, '/assets');
            fs.writeFileSync(
              path.resolve(distDir, 'precache-manifest.json'),
              JSON.stringify(urls, null, 2),
              'utf8'
            );
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client'],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
