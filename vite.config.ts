import { defineConfig } from 'vite';

// Relative base so the build works from a GitHub Pages project sub-path
// (https://user.github.io/repo/) as well as from a domain root.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2019',
  },
  server: { port: 5173 },
});
