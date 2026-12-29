/**
 * Cấu hình Vite build & tối ưu tách chunk cho mgPhoto.
 *
 * NOTE (Hiệu năng tải trang đa thiết bị):
 * - Tách riêng các thư viện nền (`vendor-react`, `vendor-color`, `vendor-state`, `vendor-icons`)
 *   khỏi mã ứng dụng chính để cache trình duyệt/Electron tái sử dụng hiệu quả và giữ chunk khởi động
 *   nhỏ gọn (< 300 kB), rút ngắn thời gian mở ứng dụng trên máy cấu hình thấp.
 * - Các gói nặng chỉ dùng theo nhu cầu (`vendor-pixi`, `vendor-onnx`, `vendor-raw`) được tách riêng
 *   và nạp động (dynamic import) khi người dùng mở tính năng tương ứng.
 */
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
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
            return 'vendor-react';
          }
          if (id.includes('/colorjs.io/') || id.includes('/culori/')) {
            return 'vendor-color';
          }
          if (id.includes('/dexie/') || id.includes('/zustand/')) {
            return 'vendor-state';
          }
          if (id.includes('/pixi.js/') || id.includes('@pixi/')) return 'vendor-pixi';
          if (id.includes('/onnxruntime-web/')) return 'vendor-onnx';
          if (id.includes('/libraw-wasm/')) return 'vendor-raw';
          if (id.includes('/lucide-react/')) return 'vendor-icons';
        },
      },
    },
  },
});
