import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { idolAutoSyncPlugin } from './scripts/vite-idol-autosync.mjs';
import { exampleImageWatchPlugin } from './scripts/vite-example-image-sync.mjs';
import { boothServicePlugin } from './scripts/vite-booth-service.mjs';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    idolAutoSyncPlugin(),
    exampleImageWatchPlugin(),
    boothServicePlugin(),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          r3f: ['@react-three/fiber', '@react-three/drei'],
          router: ['react-router-dom'],
        },
      },
    },
  },
});
