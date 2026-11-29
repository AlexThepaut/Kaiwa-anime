import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  // Deux pages : le lecteur, et le panneau quand il est détaché.
  build: { rollupOptions: { input: { app: 'index.html', panneau: 'panneau.html' } } },
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/media/**', '**/data/**'] } },
});
