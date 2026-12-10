import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built site works from a GitHub Pages subpath.
  base: './',
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
});
