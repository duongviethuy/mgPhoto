import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'vendor-react';
          if (id.includes('/pixi.js/') || id.includes('@pixi/')) return 'vendor-pixi';
          if (id.includes('/onnxruntime-web/')) return 'vendor-onnx';
          if (id.includes('/libraw-wasm/')) return 'vendor-raw';
          if (id.includes('/lucide-react/')) return 'vendor-icons';
        },
      },
    },
  },
});
