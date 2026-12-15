import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { recordingToolsViteAliases } from '../../scripts/recording-tools-path.mjs';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: false,
  plugins: [react()],
  resolve: {
    alias: recordingToolsViteAliases(),
    dedupe: ['react', 'react-dom', 'lucide-react'],
  },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    emptyOutDir: false,
    rollupOptions: {
      input: {
        prompter: fileURLToPath(new URL('./prompter.html', import.meta.url)),
        dock: fileURLToPath(new URL('./dock.html', import.meta.url)),
      },
    },
  },
});
