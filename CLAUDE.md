# CLAUDE.md

Guidance for Claude Code, and for other agents through the `AGENTS.md` symlink, working in this repo.

DiceWarsJS is a turn-based strategy game on a hex grid. It uses Vite, Vitest, PixiJS v8 and Preact on top of a pure `src/engine/`.

## Commands

Use Node.js 22.13 or newer in the 22.x series and run `npm ci` for a fresh install.

```bash
npm run dev             # Vite dev server on port 3000
npm run build           # npm run preview serves dist/. Add -- --sourcemap to debug a build.
npm test                # full Vitest suite, behind a machine-wide lock (see Testing)
npx vitest run <path>   # only the tests for the area you changed
npm run test:coverage   # coverage, with per-directory thresholds in vite.config.js
npm run lint            # ESLint 10 includes JSX support (lint:fix applies fixes)
npm run format:check    # prettier --check . as CI runs it (format writes)
```

Bot tooling: `arena` (one seeded ELO ranking), `arena:sweep` (multi-seed mean win%/ELO with 95% CIs), `new-bot`, `validate-bot`, `benchmark-bot`, `validate-community-bots`, `tournament` (built-in plus community bots; persists ELO and the leaderboard). ML scripts are under [ML bot pipeline](#ml-bot-pipeline).

**Before calling a task done**, `npm test`, `npm run lint` and `npm run build` pass, and `npm run test:coverage` stays above the thresholds in `vite.config.js`. New behavior comes with tests. The default suite includes a 36-game checkpoint smoke test. Run `CURVE_ACCEPTANCE=1 npx vitest run tests/scripts/strengthCurveE2E.test.js` for the full 810-game strength regression check.

## Architecture

`docs/ARCHITECTURE.md` has the layer diagram and data flows. The entry point is `src/main.jsx`, loaded by `index.html`.

- `src/engine/`: pure rules (`createGame`, `applyAction`, `getValidMoves`, `runAI`). Use `isValidAttack` to check a single pair. No DOM; runs in Node and the browser. `applyAction` returns a new state and never mutates the old one.
- `src/ai/`: built-in bots, `aiConfig.js` (the picker registry), `difficultyModes.js` (Easy/Standard/Hard lineups, validated against the picker at import; Custom is UI-only).
- `src/arena/`: headless bot SDK. `competitiveRoster.js` (ordered bot metadata), `competitiveBots.js` (per-bot loaders for the playable field), `builtInBots.js` (full CLI field, Node only), match and tournament runners, `elo.js`, custom-bot compiling and validation, the replay format, `encodeObservation.js`. `recordTrajectory` retains compact actions. Request `onStep` for live observations or rebuild them with `trajectoryFromReplay`.
- `src/controller/`: `GameController.js` runs the loop (title → mapPreview → playing → gameOver), human input and step-by-step AI turns. Also `KeyboardController.js`, `canvasPointer.js`, `TitleAttractMode.js`.
- `src/store/GameStore.js`: observable store (shallow-merge `setState`, error-isolated subscribers) shared by controller, renderer and UI. Use `useGameStore(store, s => [s.first, s.second])` for a fixed tuple of related state values. Selectors read only the store.
- `src/renderer/`: PixiJS (`GameRenderer`, `HexGridRenderer`, `DiceRenderer`, `BattleAnimation`, `themes.js`). `src/ui/`: Preact screens and HUD, routed by `App.jsx`. `src/audio/SoundManager.js`: Web Audio, lazy `AudioContext`.
- `src/game/` + `server/daily-leaderboard/`: Daily Conquest (`docs/DAILY_CONQUEST.md`). The leaderboard is a Cloudflare Worker + D1, off unless `VITE_DAILY_LEADERBOARD_URL` is set.
- `bots/`: sample bots. [`community-bots/registry.json`](community-bots/registry.json) holds all community bot metadata. See [submissions](community-bots/README.md). `ml/`: Python trainers.

## Bots

Built-in bots in `src/ai/` use the legacy game-object interface: they attack by setting `game.area_from` and `game.area_to`, and return 0 to end the turn. Arena and community bots use the interface in `docs/BOT_GUIDE.md`: `(state) => { from, to } | null`. Randomness comes only from `game.random()` / `state.random()`, a seeded per-decision stream; `Math.random` breaks same-seed reproducibility (#151).

Two registries hide bots independently, and the sets differ on purpose: `hidden` in `src/ai/aiConfig.js` keeps a bot out of the game-setup picker, and `hidden` in `src/arena/competitiveRoster.js` keeps it off the competitive surfaces (arena, tournament, leaderboard).

- **Picker and competitive surfaces**: the self-play personas `ai_conqueror` (the strongest net the game ships), `ai_blitz` and `ai_survivor`, which make up the Hard lineup (`docs/ml-bot/PERSONAS.md`); `ai_lookahead` (the strongest hand-written bot), `ai_strategist`, `ai_adaptive`; `ai_default` (the original game's AI, and the default Standard lineup). Personas are tagged `persona`, which keeps them out of the `ppo:gate` reference field.
- **Picker only**: `ai_defensive`, `ai_example` (the Easy lineup). Defensive also plays in attract mode (`ATTRACT_BOT_IDS`).
- **Hidden, dev/eval only**: `ai_expectimax` (the ML search baseline; usable by name from the CLI), `ai_bc` (a behavioral clone of Lookahead), `ai_ppo` (frozen v2 weights; the baseline seat in the `ppo:gate` field, whose default bar is `ai_lookahead`).

## UI and controller rules

- **Game setup.** `TitleScreen` edits the ordinary setup locally. `CustomGameDialog` applies the bot and luck draft only on Apply. It shares `SetupDialog` with Daily Conquest. Preview map and AI vs AI send the setup to the controller. Daily Conquest keeps its fixed setup separate. Size setup and map preview against the visible `fitViewport` surface. Read the preview seat, order and resolved luck from the generated game. The in-game logo opens `QuitConfirm`.
- **Reinforcing seat** (#252): `endTurn` publishes the next turn before the dice land, so the HUD reads `store.reinforcingPlayer`, not the current seat, to say whose reinforcements are landing. It is set in that same write and cleared when the next turn opens; a route that ends or abandons the match must clear it too (`ABANDONED_MATCH_STATE`).
- **Board hints**: `GameController.refreshCandidateHighlights()` is the only writer. It derives `store.candidateAreas` from the engine's `getValidMoves`, so the board can't drift from the rules. Gated on the `boardHints` preference; null for a spectator or on an AI's turn.
- **Attack preview.** Select a source and a legal target through `handleTerritoryClick`. A different target replaces `store.attackPreview` without consuming RNG or writing history. Roll dice and reselecting the current target (`rollOnReselect`, on by default) both call `confirmAttack()`, the only path that spends the preview and submits a human attack. Escape, Clear and water all go through `cancelSelection()`, which dismisses `supplyGroup` first so the player can return to the same preview.
- **Board input.** `canvasPointer.js` hit-tests on press. Touch input waits for a completed tap on the same store snapshot. Pinching or dragging cancels the tap. When Settings is open, its outside press reaches the controller before the dropdown closes, so it cannot confirm an attack.
- **Board layout.** `fitViewport` limits the UI to the visible browser height. Map preview, replays and the playing HUD each reserve room for controls and pass their remaining map slot to `setBoardViewport`. The HUD also provides `setRollViewport`. Use the actual CSS boxes for layout and the same transforms for hit testing. `visibleBoard` and Pixi show the pre-roll board until the battle settles. The engine commits on confirmation.
- **Dice art.** `scripts/render-dice.py` renders the logo, board and site icons from one Blender model. See `docs/ARCHITECTURE.md` for the commands. Keep sheet columns in seat order and share the views through `stackArt.js`. The stored `diceDisplayMode` value `'dice'` means Auto (`DICE_STYLES` in `PreferencesManager.js`). `stackLayout.js` fits eight dice per territory at one board-wide size, independent of current counts and owners. Auto switches the whole board to angled counts on compact or crowded maps. Use the fixed bases for navigation and the visible piece centers for routes.
- **Overlay clears.** Hints sit below focus, selection, connection lines and dice. Use `clearSelectionHighlights()` mid-game to preserve focus. Use `clearHighlights()` only when leaving play and clearing `store.focusedAreaId` together.
- **The board is real DOM.** `BoardFocus` renders one button per live territory in a visually hidden `role="application"` group. Tab visits the human's territories and eligible targets while choosing an attack. During a preview, Tab moves from the target directly to Roll dice. Derive move labels and legal targets from `getValidMoves`. `store.focusedAreaId` mirrors DOM focus. `KeyboardController.js` owns the arrows, E and Escape, and defers to dialogs and Settings.
- **Route-change focus**: a screen reached through a control that unmounts with the old screen focuses its primary control once, on mount, with `focus({ preventScroll: true })` (TitleScreen Preview map, MapPreview Play or Watch, ReplayViewer Play or Back, TopNav's `aria-current` tab). GameOverScreen focuses Copy result or Home with a plain `focus()`, so its card scrolls the button into view on short screens, and waits if the rules card is open. The playing screen places no focus.
- **Mounted outside the screen switch**: `RulesModal` (opened by `store.rulesOpen`; its capture-phase Escape runs before QuitConfirm's) and `ScreenReaderAnnouncer` (the only `role="status"` region). `useAnnouncer` speaks only on `playing`/`gameOver` and resets to `''` elsewhere, because a same-string `setState` is a no-op and the next game's identical line would go unspoken.
- **Theming**: DOM screens use the `var(--ui-*)` variables that `applyThemeVars.js` writes; `getTheme` is for the PixiJS renderer only.
- **Touch targets**: on a coarse pointer, compact controls are at least 40px tall and primary ones 44px; `tests/ui/touchTargets.test.js` pins them. Keep a selector's `@media (pointer: coarse)` `min-height` as its last `min-height` in the sheet. A later rule with the same specificity overrides it, even inside a layout media query: that is how Clear shrank to 36px on landscape phones.
- **Bot screens.** Arena and Tournament share `BotCompetition`. Import only the data in `competitiveRoster.js` for setup and badges. `useCompetition` creates a worker on Start and terminates it on Stop, completion or unmount. Keep the engine, bot implementations and weights out of the picker. Give visible bots dynamic loaders in `competitiveBots.js` so only seated bots and their weights are fetched (#223). Bind hidden bots in `builtInBots.js`.
- **Replay navigation.** `BotHub` stays mounted and hidden while its replay is open so Back can restore focus to the button that opened the replay, plus the scroll position, sort and results. Game over and shared links have separate return paths. `sharedReplay.js` validates copied recordings before playback. The viewer reconstructs boards with `recordHistory: false` and never runs bots.
- **Attract mode**: `TitleAttractMode.js` plays behind `ATTRACT_SCREENS` (arena, tournament, leaderboard) with heuristic bots only (`ATTRACT_BOT_IDS`). The illustrated title hides the canvas and suspends Pixi drawing through `GameRenderer.setRendering`. Leave the ticker available to finish pending animations.
- **Luck handicap** (#179): `config.luck` (0/1/2, `LUCK_LEVELS` in `src/utils/config.js`) applies only under the Custom difficulty. `resolveLuck(difficulty, luck)` enforces that, and the controller applies it again at the seam every caller goes through. `luckToHandicap` produces the engine's `config.handicap = { playerId, level } | null`: the human rolls `level` extra dice and drops the lowest `level`, attacking and defending. Spectator, attract, arena and tournament games never get one. Replay v2 whitelists it, and `rejectMap` (New map) must rebuild it or it is lost.

## ML bot pipeline

`docs/ml-bot/` is the source of truth; read `README.md` first, then PLAN, DECISIONS, LOG, RESULTS. When editing: append to DECISIONS.md and RESULTS.md; prepend to LOG.md after its header (newest first); record a persona kill-gate outcome as an `_(Outcome YYYY-MM-DD: …)_` note on its §10.8 bullet in PERSONAS.md.

- **Trainers**: `ml/` holds `dicewars_bc` (behavioral cloning) and `dicewars_ppo` (PPO league), with their own `pyproject.toml`, `requirements.txt` and `ml/tests/` (pytest). Train on the GPU box `shodan`; a CPU box is fine for the dev loop.
- **Pipeline**: `npm run selfplay` (JSONL corpus) → `encode-corpus` → train in `ml/` → export with `dicewars_bc.export_weights`. The PPO loop runs on `ppo:env-server`. `ppo:gate` measures strength, `ppo:curve` scores a run's whole `eval/` stream (`STRENGTH_CURVE.md`), and the `behavior:*` scripts measure how a bot plays differently (`EVAL_HARNESS.md`; the kill gate for persona retrains).
- **Shipped weights**: `bcPolicyWeights.js`, `ppoPolicyWeights.js` and one `<persona>PolicyWeights.js` per persona, in `src/ai/`, run by the pure-JS forward pass in `bcForward.js`. `competitiveBots.js` loads `makePolicyBot.js` and the selected model. The ES module worker reuses the same model URLs. Inference sizes the input to the live board, including the sentinel at row 0. Training uses an explicit fixed height. The evaluation helper in `ai_bc.js` also loads the BC baseline. The named export commands overwrite repository files. To compare a trial while keeping the frozen PPO seat, follow §5 of `scripts/shodan/RUNBOOK.md`. Exports are packed (base64 Float32, decoded by `unpackPolicyWeights.js`), so a packed export must target `src/ai/` or it fails; PPO-league snapshots in a temp dir pass `--no-packed`. Repack a module with `python -m dicewars_bc.export_weights --repack-js <file.js> --out <file.js>`.
- **Long runs on shodan**: follow `scripts/shodan/RUNBOOK.md`. Launch only through a Task-Scheduler-owned `wsl.exe`; `nohup` or `&` over SSH is reaped when the WSL2 VM idles out (logs stop at step 0, no error, `uptime` resets). Afterwards run `schtasks /Delete /TN <name> /F`, or the AtStartup trigger relaunches the finished run on reboot. (`Unregister-ScheduledTask -Confirm:$false` fails over SSH: `$false` arrives as `\False`.)
- **Mid-run probes**: runs export gate-ready weights every 1M steps to `ml/runs/<run>/eval/`. Gate one locally (about 8 min on a Mac): `npm run ppo:gate -- --weights <f>.weights.js --fixture <f>.fixture.json --name <NonColliding>`.

### JS ↔ Python contracts

- **Observation encoding** (`src/arena/encodeObservation.js` + `ENCODING_VERSION` + the corpus `manifest.json`): a change to feature columns or their order bumps `ENCODING_VERSION` and lands in the same commit as the trainer change. Since v3 changes are append-only; existing columns never move or renormalize. JS inference accepts any `SUPPORTED_ENCODING_VERSIONS` stamp (older nets ignore the new tail columns); the Python trainer accepts only the current version.
- **PPO frame header** (`scripts/lib/obs-frame.mjs` ↔ `HEADER_STRUCT` in `ml/dicewars_ppo/constants.py`) is separate from the observation tensor. Reward-only signals go in the header, which the net never sees; `HEADER_STRUCT_SHAPED` (behind `--reward-shaping`) deliberately doesn't bump `ENCODING_VERSION`, which would trip the weights' version guards. Header changes still need the JS emitter and Python parser in one commit.

## Testing

- Vitest runs with `globals: true` in the `node` environment. A test that touches `document`, `window`, `localStorage`, canvas or a Preact render must start with `// @vitest-environment jsdom`, or it fails with `X is not defined`.
- Shared mocks and fixtures: `tests/mocks/`. Helpers: `tests/helpers/` (e.g. the WCAG contrast helper `contrast.js`; `cssSheets.js`, which parses `src/ui/*.css` for the touch-size, theme-variable and contrast pins; `fixedColorPairs.js`, the fixed-colour rules those pins measure). Run `npm run test:benchmark` for all built-in bots outside coverage. The suite runs the four PPO socket checks.
- The controller clears a roll and then writes its next state (the next attack, the end of the turn or game over) with no `await` between, so Preact renders both writes as one update. A test of a hook or component that reacts to `battleResult` must make both store writes inside one `act()`. Settling each attack in its own `act()` renders a state the real game never shows, and missed the announcer dropping every bot attack (#244).
- Several full-suite runs at once can exhaust RAM. Each run is capped at 50% of cores (`maxWorkers`), and `npm test` / `npm run test:coverage` queue on a machine-wide lock (`scripts/test-lock.sh`). Subagents don't run the full suite; they run `npx vitest run <path>` or the `game-test` skill, and the main agent runs `npm test` once at the end.

## Conventions and gotchas

- Imports use relative paths; there are no path aliases. Validate inputs at boundaries and surface errors instead of swallowing them. Commits follow conventional commits (`feat:`, `fix:`, `docs:`, ...). Update the relevant doc, and this file, when workflow or architecture changes.
- **Hosting**: `deploy.yml` publishes `dist/` to GitHub Pages at the root of https://dicewars.cc/, so Vite keeps its default base `/`. The custom domain is set in the repo's Pages settings (an Actions deploy ignores a `CNAME` file); DNS is at Squarespace.
- **Pre-commit**: husky runs lint-staged (`eslint --fix` + `prettier --write` on staged JS; `prettier --write` on JSON/MD/YAML). It has occasionally left a Markdown file unformatted; if CI's `format:check` flags one, run `npx prettier --write <file>`.
- **Line width** is Prettier's `printWidth: 100`, with deliberately no ESLint `max-len`. Prettier doesn't reflow comments, so don't hand-wrap them to 100.
- **Worktrees.** The SessionStart hook shares the main checkout's `node_modules` only when both lockfiles match. Before any install in a linked worktree, run `if [ -L node_modules ]; then unlink node_modules; fi` from its root. Even `npm ci` can delete files through the shared link. Run `npm ci` for an independent install.
- **`gh pr merge --delete-branch`** from a worktree merges, then fails local cleanup (`'master' is already used by worktree`). Confirm with `gh pr view <n> --json state`, then `git push origin --delete <branch>`, `git worktree remove <path>`, `git branch -D <branch>`, `git pull --prune` on master.
