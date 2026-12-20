# Testing strategy

This document describes how the DiceWarsJS test suite is organized and run. The
project is fully modernized (Vite + PixiJS + Preact on a pure `src/engine/`), and
the suite runs on **Vitest**.

## Testing framework

We use **Vitest** (configured in the `test` block of `vite.config.js`, so the test
runner shares the build's module resolution). It provides:

- A fast Vite-native test runner with parallel, worker-based execution
- A Jest-compatible assertion API (`expect`) and mocking (`vi`)
- Coverage reporting via the V8 provider
- Watch mode for development

`globals: true` is enabled, so `describe`, `it`, `test`, `expect`, `vi`,
`beforeEach`, and `afterEach` are available without importing them. Add
`import { vi } from 'vitest'` only when you want explicit types.

## Test environment: `node` by default, `jsdom` opt-in

To keep memory down, the suite defaults to the lightweight **`node`** environment
rather than booting a full DOM in every worker. Most of the suite is pure
engine/AI/arena logic that never touches the DOM.

A test that touches `document`, `window`, `localStorage`, canvas, or renders a
Preact component must declare jsdom on the **first line of the file**:

```javascript
// @vitest-environment jsdom
```

Without that docblock, DOM globals are undefined and the test fails with errors
like `window is not defined`.

## Directory structure

Tests live under `tests/`, mirroring the `src/` layout, plus shared fixtures in
`tests/mocks/` and shared utilities in `tests/helpers/`:

```
tests/
├── ai/            # Built-in AI strategies
├── arena/         # Bot SDK: validation, execution, ELO, tournaments, replays
├── audio/         # SoundManager
├── controller/    # GameController, KeyboardController, TitleAttractMode, canvasPointer
├── engine/        # Pure engine: state, map gen, battles, turns, RNG
├── renderer/      # PixiJS rendering (hex grid, dice, themes, layout)
├── store/         # GameStore, PreferencesManager
├── ui/            # Preact components and hooks
├── utils/         # Configuration (map-size presets)
├── scripts/       # CLI tooling (arena, bot validation)
├── benchmarks/    # AI performance benchmarks (*.benchmark.js)
├── helpers/       # Shared test utilities (e.g. contrast.js — WCAG arithmetic)
├── mocks/         # Shared test fixtures (e.g. areaData.js, gameMock.js)
└── setup.js       # Global setup (registered via setupFiles)
```

Vitest collects `tests/**/*.test.{js,cjs}`, `src/**/*.test.js`, and
`tests/benchmarks/*.benchmark.js` (see `include` in `vite.config.js`).

`tests/setup.js` stubs two globals jsdom is missing, both to keep the runs
quiet: a minimal canvas 2D context, because PixiJS probes
`canvas.getContext('2d')` at import time and would otherwise log noisy "Not
implemented" errors, and a `window.matchMedia` answering `matches: false`, which
this jsdom does not implement at all and which `PreferencesManager` reads for the
system reduced-motion preference (that read is inside a try/catch and answers
`false` without the stub too, so what the stub settles is the noise and the
answer). Both guard on the global they patch, so the
file is a no-op under the default `node` environment.

## Test types

- **Unit**: individual functions/modules in isolation (e.g. battle resolution,
  map generation, an AI's move selection, map-size preset resolution).
- **Integration**: modules working together (e.g. the controller driving the
  engine, the store notifying subscribers).
- **Benchmarks**: comparative AI performance under `tests/benchmarks/`, run
  separately from the correctness suite.

## Mocking strategy

- **Module dependencies**: `vi.mock('../path')` to isolate the unit under test.
- **Functions/spies**: `vi.fn()` and `vi.spyOn(obj, 'method')`; restore with
  `vi.restoreAllMocks()` / `mockRestore()` (e.g. silencing a `console.warn`).
- **DOM / browser APIs**: opt into jsdom (see above); `localStorage`, canvas, and
  similar are then available or stubbed via `tests/setup.js`.

## Running tests

```bash
# Run the whole suite (serialized through a machine-wide lock)
npm test

# Watch mode during development
npm run test:watch

# With coverage
npm run test:coverage

# AI benchmarks only
npm run test:benchmark

# A single file or directory (fastest while iterating)
npx vitest run tests/engine/BattleResolver.test.js
npx vitest run tests/ai/

# Filter by test name
npx vitest run -t "map size presets"
```

### Running tests safely (resource limits)

Each forked worker can hold a jsdom instance worth hundreds of MB, so running
several full suites at once can exhaust RAM. Two guardrails are in place:

1. `maxWorkers: '50%'` in `vite.config.js` caps a single run's worker count.
2. `npm test` and `npm run test:coverage` go through a machine-wide lock
   (`scripts/test-lock.sh`), so only one run executes at a time. Concurrent
   callers queue rather than pile up.

When work is split across multiple agents, **do not** have each one run the full
`npm test`. Run only the relevant files with `npx vitest run <path>`, and let a
single final `npm test` validate the whole suite.

## Code coverage

Coverage uses the V8 provider over `src/**/*.{js,jsx}`. Thresholds are enforced in
`vite.config.js` (the authoritative source); current floors:

| Scope         | Statements | Branches | Functions | Lines |
| ------------- | ---------- | -------- | --------- | ----- |
| Global        | 55         | 50       | 60        | 55    |
| `src/engine/` | 70         | 50       | 70        | 70    |
| `src/arena/`  | 70         | 50       | 70        | 70    |
| `src/utils/`  | 30         | 25       | 30        | 30    |

These are floors set to current reality; raise them as coverage improves. Generate
a local report with `npm run test:coverage` (HTML output lands in `coverage/`).

## Writing tests

1. **Descriptive names**: say what behavior is verified, not which function runs.
2. **AAA**: structure each test as Arrange, Act, Assert.
3. **Isolation**: no test may depend on another's state; reset shared state in
   `beforeEach`.
4. **Determinism**: seed any randomness; avoid wall-clock and order dependence.
5. **Behavior over implementation**: assert on observable outcomes.
6. **Pick the right environment**: keep pure-logic tests in `node`; add the jsdom
   docblock only when a test genuinely needs the DOM.

Example (pure logic, `node` environment, using Vitest globals):

```javascript
import { resolveMapSize } from '../../src/utils/config.js';

describe('resolveMapSize', () => {
  test('falls back to the default preset for an unknown size', () => {
    // Arrange
    const unknown = 'enormous';

    // Act
    const preset = resolveMapSize(unknown);

    // Assert: medium is the default
    expect(preset).toEqual({ mapWidth: 28, mapHeight: 32, maxAreas: 32 });
  });
});
```

## Manual checks

Contrast is pinned by unit tests, but the light theme is not the one anyone
develops in, so walk it once before shipping a UI change (#220). Open Settings,
select the light theme and go through the whole loop.

1. **Title.** Check the illustrated dice, selected choices, Preview map,
   Daily Conquest and footer links. Select each map size and check that
   neighboring hexagons share a full edge. Visit a bot screen, check its live
   board and return through Battle. Focus should return to Preview map.
2. **Setup.** Open Custom. Each seat badge should have a visible edge.
   Change a bot and your luck, then close with Escape. Reopen and confirm
   the changes were discarded. Try again with Apply and check that Back
   from map preview restores the choices.
3. **Map preview.** Check the summary, starting color, territory count and turn order.
   Choose New map and verify the starting position describes the new board.
   AI vs AI should identify the opening color and offer Watch.
   To check the fallback notice, go offline in DevTools after the home
   screen loads, choose a previously unused persona or community bot under
   Custom, apply and choose Preview map. The bot should fall back to the
   default and the preview should tell you which seat changed.
4. **An AI turn** should mark the current seat, name the bot and show each
   attack in the dock below the board. The map changes when the dice settle.
5. **Your turn** should highlight playable stacks. Select a source and compare
   targets. Check both counts, odds, the attack arrow, solid and dashed links,
   and projected reinforcements. Inspect Largest group, dismiss it and check
   that the same preview returns. Reselect that target to roll once. Try
   holding Enter on a new target to check it only previews. Turn off
   **Reselect target to roll** in Settings and verify that selecting the
   target again leaves the preview open. Clear with Escape or water, then
   attack using Tab to reach Roll dice. Verify E ends the turn.
6. **Results.** Play two players on a Small map at 4× speed. Check the
   final heading, player badge and campaign report. After a win, check that
   Home and History sit together above a smaller Try again, with no How to
   play. After a loss, Home and Try again should sit above History and How
   to play. Try again should restore the starting board. In a match with
   three or more players, open History after elimination, go back and choose
   Spectate to watch the remaining bots. Daily Conquest should offer Practice
   again and keep the scored result intact.
7. **Bot screens.** Start an Arena run, stop it and change the roster. Run
   again and open Settings while waiting. The result should leave focus in
   Settings. Try both tournament formats, including an odd number of bots
   for elimination. Check that Change setup remembers your choices and
   switching tabs stops a long run.

Then repeat the walk with **Color-blind: on**. It swaps the player and dice
palettes, so every seat badge, stack icon and odds meter changes color while the
chrome around them does not.

### Phone viewports (#222)

See the [Tabletop walkthrough](playtest/tabletop.md) for reference screenshots.

jsdom does no layout. Check the rendered screens at **360, 390 and 414px**
wide, with the toolbar visible and hidden. Also try short landscape windows
and tablet widths. Check that the setup choices, Preview map, Daily Conquest
and footer links all fit. Select **8 players** and open Custom in portrait
and landscape. Scroll to the last bot and verify Apply stays in reach. Check
the daily details, How to play and Settings with the browser toolbar open.
Return to setup and choose **Preview map**.

On **map preview**, verify that Back, Play and New map are visible and tappable
without scrolling. Test with the browser toolbar open and closed, including a
page taller than the visible area (for example, 956 CSS pixels with 837 visible).
The board should move with the setup summary and stay above it. Try New map,
rotate the phone, then choose Play. At normal zoom, check that the board
fills the available width without forcing the page wider than the phone.
Repeat on Daily Conquest, which omits New map.

1. **HUD.** Check that all eight badges and land counts fit, and that opening
   the turn order shows every player's stats. The board should stay in the
   same position when selecting, previewing, inspecting and rolling. Rotate
   the device and check the controls again. Select the logo while previewing
   an attack. Keep playing should return to the same position. Repeat with
   Daily Conquest in landscape. With a target previewed, begin a
   pinch on the target and pan. The preview should stay open. Tap the enlarged
   target once to roll, then zoom out. Test a rapid double tap on both
   Clear and Roll dice with reduced motion on and 4× speed. Neither should
   trigger End turn. Check the keyboard path through Settings and the rules
   card back to the board.
2. **Leaderboard.** Check the published table and both competition results.
   Sort by a column and confirm that ranks and badges stay with their bots.
   Under 560px of table space, Avg place and Atk% disappear. If the active
   sort column is hidden, use Reset. In Notable matches, expand an entry,
   choose Watch, then go back. The same entry should be open and focused.
3. **Replays.** Try step forward, play, pause, speed, the position slider,
   Restart and the player list. Jump to the end and step backward. Check
   a ten-player match. Open a copied link in a new tab and return home.
   A truncated link should show an error and leave setup usable.
4. **Touch and Settings.** Check the edges of each hit area and the last
   preference in the scrollable panel. Include home at 668×468 and a game
   at 460×254. Labels should stay inside the left edge. Escape should focus
   the Settings button. Repeat with mouse and keyboard.
   With an attack pending, try each Dice style. Auto should show angled
   counts across the board on phones and when a crowded map would need
   dice under 14 CSS pixels wide. Manual choices should survive rotation
   and reload. Check the odds and both counts as you switch. In Stacks,
   dice should share one size and stay planted through reinforcements,
   especially when a fifth die starts the second column. Select either
   column, including the top of the taller stack, then repeat with the
   color-blind palette.
5. **Every screen.** Verify `document.documentElement.scrollWidth === innerWidth`.
   Check for controls overlapping the browser toolbar, including the replay
   deck and the daily result form with the keyboard open.

## Continuous integration

Tests run in CI on every pull request as part of the single `build-and-test` job,
which runs format checking, linting, the build, `test:coverage`,
`test:benchmark` and the PPO environment smoke checks. A PR must be green to merge. See
[`CI_CD.md`](./CI_CD.md) for the full pipeline.
