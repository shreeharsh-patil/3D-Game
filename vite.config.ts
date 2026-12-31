import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error plain JavaScript handler, shared with server.js and Vercel
import aircraft from './api/aircraft.js';

/** Serve /api/aircraft in `vite` and `vite preview` without the Express server. */
const aircraftApi = (): Plugin => {
  const use = (m: Connect.Server) => void m.use('/api/aircraft', aircraft as Connect.NextHandleFunction);
  return { name: 'aircraft-api', configureServer: (s) => use(s.middlewares), configurePreviewServer: (s) => use(s.middlewares) };
};

export default defineConfig({
  plugins: [react(), aircraftApi()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8080',
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-three': ['three'],
          'vendor-maplibre': ['maplibre-gl'],
          'vendor-firebase': ['firebase/app', 'firebase/auth', 'firebase/firestore'],
          'vendor-react': ['react', 'react-dom', 'lucide-react', '@vis.gl/react-google-maps'],
        },
      },
    },
  },
});
