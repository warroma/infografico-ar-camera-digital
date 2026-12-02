import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

function saveMindPlugin() {
  return {
    name: 'save-mind-dev-endpoint',
    configureServer(server) {
      server.middlewares.use('/__save-mind', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const buf = Buffer.concat(chunks);
          const outPath = path.resolve(process.cwd(), 'public/assets/infografico.mind');
          fs.writeFileSync(outPath, buf);
          res.statusCode = 200;
          res.end(`OK ${buf.length} bytes -> public/assets/infografico.mind`);
        });
      });
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [saveMindPlugin()],
  server: {
    port: 5173,
    strictPort: false
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 4096,
    sourcemap: false
  }
});
