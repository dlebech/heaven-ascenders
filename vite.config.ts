import { defineConfig } from 'vite';

// One origin for everything: phones on the LAN (or a tunnel) only need the Vite URL.
const SERVER = process.env.SERVER_URL || 'http://localhost:2567';
export default defineConfig({
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/api': { target: SERVER, changeOrigin: true },
      '/colyseus': { target: SERVER, changeOrigin: true, ws: true, rewrite: (p) => p.replace(/^\/colyseus/, '') },
    },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
