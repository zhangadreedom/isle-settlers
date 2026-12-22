import path from 'node:path';
import { defineConfig } from 'vite';
const src = path.resolve(process.env.BOARD_SRC);
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  publicDir: path.join(import.meta.dirname, '../public'),
  define: { __APP_VERSION__: '"visual"' },
  resolve: {
    alias: [{ find: /^@src\//, replacement: src + '/' }, { find: /^three$/, replacement: 'three/webgpu' }],
    dedupe: ['three'],
  },
  server: { fs: { strict: false } },
  worker: { format: 'es' },
  build: { target: 'es2022', outDir: path.resolve(process.env.BOARD_OUT), emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
