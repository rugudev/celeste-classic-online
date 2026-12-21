import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import pkg from './package.json' with { type: 'json' };

/** The commit being built: every push to main deploys, not only tagged ones. */
function commit(): string {
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return ''; // built from a download, without git
  }
}

export default defineConfig(({ command }) => ({
  // Relative base so the built site works from a GitHub Pages subpath.
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // A dev server outlives commits and serves uncommitted code.
    __APP_COMMIT__: JSON.stringify(command === 'build' ? commit() : 'dev'),
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    // The game, and the course editor as a page of its own.
    rollupOptions: { input: { main: 'index.html', editor: 'editor.html' } },
  },
}));
