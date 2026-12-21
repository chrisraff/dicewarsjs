import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

/*
 * GitHub Pages serves the game at the root of https://dicewars.cc/, so every mode
 * keeps Vite's default base ('/'). A subpath deploy would need `base` set here.
 */
export default defineConfig({
  plugins: [preact({ devToolsEnabled: false })],

  server: {
    port: 3000,
    open: true,
  },

  // Code splitting keeps unselected bots and their policies out of a run.
  worker: { format: 'es' },

  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          pixi: ['pixi.js'],
        },
      },
    },
  },

  test: {
    // DOM suites opt into jsdom with an environment docblock.
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.{js,cjs}', 'src/**/*.test.js'],
    globals: true,
    // Limit peak RAM within one run. scripts/test-lock.sh serializes full runs.
    maxWorkers: '50%',
    minWorkers: 1,

    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'lcov', 'html'],
      thresholds: {
        statements: 55,
        branches: 50,
        functions: 60,
        lines: 55,
        'src/utils/**/*.js': {
          statements: 30,
          branches: 25,
          functions: 30,
          lines: 30,
        },
        'src/engine/**/*.js': {
          statements: 70,
          branches: 50,
          functions: 70,
          lines: 70,
        },
        'src/arena/**/*.js': {
          statements: 70,
          branches: 50,
          functions: 70,
          lines: 70,
        },
        // Daily Conquest recipe, journal, share text, leaderboard client and the
        // replay verifier the server trusts: small pure modules, held near full.
        'src/game/**/*.js': {
          statements: 90,
          branches: 80,
          functions: 90,
          lines: 90,
        },
      },
    },
  },
});
