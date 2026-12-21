import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig(({ command, isPreview }) => ({
  /*
   * GitHub Pages serves this project at https://ivanlay.com/dicewarsjs/, so the
   * production build and its preview use the same asset base. Dev/test stay at '/'.
   */
  base: command === 'build' || isPreview ? '/dicewarsjs/' : '/',

  plugins: [preact({ devToolsEnabled: false })],

  server: {
    port: 3000,
    open: true,
  },

  /*
   * The competition worker imports each bot on demand, so a run downloads only
   * the policy nets it seats (#223). Vite's default iife worker format cannot
   * split chunks and would inline every net; useCompetition already starts the
   * worker with { type: 'module' }.
   */
  worker: {
    format: 'es',
  },

  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          pixi: ['pixi.js'],
        },
      },
    },
  },

  test: {
    /*
     * jsdom boots a full DOM in every worker (~150-400MB each), but most of the
     * suite is pure engine/AI/model logic that never touches the DOM. Default to
     * the lightweight Node environment; the ~18 browser-facing suites opt back
     * into jsdom with a `// @vitest-environment jsdom` docblock at the top of the
     * file. This slashes per-run memory and speeds the suite up. New DOM tests
     * (touching document/window/localStorage) must add that docblock.
     */
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.{js,cjs}', 'src/**/*.test.js', 'tests/benchmarks/*.benchmark.js'],
    globals: true,
    /*
     * Cap forked workers so a single run can't grab every core, and so several
     * concurrent runs (e.g. parallel Claude Code subagents) can't multiply their
     * jsdom workers into an out-of-memory crash. '50%' = 4 workers on 8 cores.
     * Pair this with the machine-wide lock in `npm test` (scripts/test-lock.sh),
     * which keeps separate runs from overlapping in the first place.
     */
    maxWorkers: '50%',
    minWorkers: 1,

    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'lcov', 'html'],
      thresholds: {
        // Global floor set to current reality (~57.7%); raise as coverage improves.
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
}));
