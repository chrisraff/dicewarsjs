# DiceWarsJS architecture

The browser entry point is [src/main.jsx](../src/main.jsx). The headless engine and arena also run in Node. For a debuggable production build, run `npm run build -- --sourcemap`. The default build omits source maps.

```text
Human input → GameController → engine.applyAction → new game state
                  ↓
              GameStore → Preact screens and PixiJS board

Arena / tournament → runMatch → engine.applyAction
```

## Directory guide

- `src/engine/` owns seeded maps, legal moves, battles, turns and immutable state transitions. Use `getValidMoves` to enumerate choices and `isValidAttack` to check a single pair.
- `src/controller/` runs the browser game loop and handles keyboard and pointer input. `src/store/` shares observable state and persists preferences. `src/game/` holds attack previews, Daily Conquest and replay verification.
- `src/ui/` renders Preact screens and the accessible board controls. `src/renderer/` draws the board and animates rolls with PixiJS. `src/audio/` plays sounds through a lazy Web Audio context.
- `src/ai/` holds the [built-in opponents](ai/DEVELOPER_GUIDE.md). `src/arena/` adapts bots, runs matches and tournaments, and handles ratings, recordings and training observations.
- `src/utils/` maps setup choices to engine configuration.

## Playing a game

### Setting up a game

`TitleScreen` restores the ordinary setup from `store.config`. A native
`SetupDialog` keeps the bot and luck draft in `CustomGameDialog` until Apply.
Closing it discards the draft. Preview map and AI vs AI call
`GameController.startNewGame`, which remembers the choices for Back. The
Daily Conquest tile opens a separate dialog with today's status and starts
the fixed challenge through `startDailyGame`. The controller loads seats
concurrently, keeping names and any fallback warnings in seat order.
`useGameStore` compares a fixed tuple of selected values so hover and
focus changes leave unrelated components alone.

The title uses its own artwork. `main.jsx` hides the canvas and detaches
Pixi's draw callback there, letting any remaining animation callbacks finish.
`TitleAttractMode` runs only on Arena, Tournament and Leaderboard. The
renderer resumes when a board becomes visible.

`SetupArt` layers the wordmark and sparkles over `src/ui/home-dice.webp`.
The logo and board use the same rounded die model. The logo uses a perspective
camera. An orthographic camera captures three views for each seat in both
palettes for the board. The two numbered views leave one face blank for the
live count. The browser loads transparent WebP images. The site icons use
the purple die from the logo, with its original perspective and lighting.
Regenerate the artwork from the repository root with Blender 5.2. The
`--icons` command also needs FFmpeg on your path to export the transparent
tab icons and the opaque 180-pixel Apple touch icon.

```sh
blender -b --factory-startup --python-exit-code 1 -P scripts/render-dice.py -- src/ui/home-dice.webp
blender -b --factory-startup --python-exit-code 1 -P scripts/render-dice.py -- --board src/renderer/board-dice.webp
blender -b --factory-startup --python-exit-code 1 -P scripts/render-dice.py -- --icons public
```

On macOS, use `/Applications/Blender.app/Contents/MacOS/Blender` in place
of `blender` if it isn't on your path. For a quick preview, replace
`src/ui/home-dice.webp` with `preview.png --draft`. Append `--blend dice.blend`
to save the editable scene as well.

### Human player makes a move

```
Territory click or keyboard activation → GameController.handleTerritoryClick()
  → getValidMoves validates a source, then a target
  → getAttackPreview computes odds and supply changes without rolling
  → GameStore publishes attackPreview to the HUD and the map
  → compare another target, clear, or confirm the preview
  → Roll dice and reselecting the same target (rollOnReselect defaults to on) call confirmAttack
  → confirmAttack checks the board and selection and consumes the preview
  → engine.applyAction({ type: 'ATTACK', from, to })
  → GameStore publishes the result and the new state
  → dice settle below the board, then Pixi and the HUD reveal the outcome
  → refreshCandidateHighlights derives the next playable territories
```

`src/game/attackOdds.js` computes the probability of a strictly higher total.
Custom luck uses the distribution of the kept faces. The preview's supply
projection joins every distinct friendly component adjacent to the target
once and compares the resulting size with the existing largest group.
Inspecting that group temporarily hides the attack. Returning restores it.

`index.html` caps the canvas at the window bounds so Pixi's initial or
pre-rotation pixel width cannot enlarge the mobile viewport it measures.
`src/ui/fitViewport.js` limits the UI to the smaller of the canvas window and
the visible viewport as browser controls open and close. Pinch zoom preserves
the layout in CSS pixels. The canvas allows native panning and pinch zoom.
`canvasPointer.js` waits for touch release on the same store snapshot and
discards drags, multi-touch and cancelled gestures.

Map preview reserves room for its buttons before sizing the map. It shows
the human seat or the opening bot using the generated board's players and
turn order. The in-game logo opens `QuitConfirm`, which keeps the current
selection on cancellation. The playing screen takes over
with separate map and dice slots in `src/ui/tabletop.css`.
`GameRenderer` observes those boxes. `boardGeometry.js` builds contours, fits
the occupied board and maps pointer locations back to cells. Hit testing
checks visible dice first. Static land is separate from hints and pieces.
Ordinary moves redraw only changed stacks. `setPreferences` applies visual
settings and `effects.js` owns short-lived ticker effects.

`DiceRenderer` resolves the stored `diceDisplayMode` value `'dice'` (Auto,
see `DICE_STYLES` in `PreferencesManager.js`) for the whole board.
It uses angled counts if the map slot is narrower than 560 CSS pixels or
shorter than 340. Otherwise it tries stacks and switches to angled counts
if a die would be narrower than 14 CSS pixels. Explicit styles survive
resizing, except that Stacks falls back to angled counts when no stack
layout fits the map. Plain number badges cover slow or failed image loads.

`stackLayout.js` projects the territory contours into screen proportions.
It fits two columns of four on each land, including the bases and shadows,
and checks clearance against neighboring towers. All dice share one width.
The renderer reuses the placement across captures, reinforcements and
palette changes. Keyboard navigation follows the fixed bases. The attack
arrow follows the visible centers and dimensions as the stacks grow.
Numbered dice can shift within their original hexes to keep labels legible.

The renderer caches a texture per seat, count and column arrangement for
the active view and palette. `StackIcon` shares those views through
`stackArt.js`, keeping both counts visible in the forecast even in Stacks mode.

### Timing and cancellation

The action and match journal advance on confirmation. `battleResult.before`
keeps the old immutable board available to the `visibleBoard` selector during
the roll. After awaiting an animation the controller checks the game generation
and board identity before repainting. An abandoned AI turn can release only its
own running guard. Returning from a replay restores the live map before spectating
resumes incremental drawing.

### AI player takes a turn

```
GameController advances to AI turn
  → GameController steps engine.runAI + applyAction one move at a time (its own loop, so each battle can animate)
  → AI function reads the legacy game view, returns one attack or ends its turn
  → engine applies each attack, then END_TURN
  → GameStore.setState(newState) after each step
  → Renderer animates battles
```

Both the arena and the game use `engine/legacyView.js` for the older bot interface.
`ai/searchBoard.js` supplies the capture and income calculations shared by the search
bots and observation encoder. See the [move contracts](ai/DEVELOPER_GUIDE.md#move-contracts).

### Reinforcement at the end of a turn

```
applyAction({ type: 'END_TURN' })
  → read the ending player's largestGroup, updated on capture
  → distributeReinforcements() places available dice using the game RNG
  → advance to next player
```

`GameController.endTurn` publishes the next turn's state before the dice land,
so the store's current seat has already moved on. The same write sets
`reinforcingPlayer` to the seat that just ended its turn. It stays set through
the animation and the short pause after it, and the next turn's start clears it
(as do game over and every route that abandons the match). The HUD reads it to
say whose dice are landing.

### Daily Conquest and the campaign journal

Human games also keep a small campaign journal (`src/game/matchJournal.js`)
beside each resolved attack and end-turn transition. It consumes no RNG and
does not change engine state; the controller freezes it at the human's result,
including an early elimination, for the campaign report.

Daily Conquest (`src/game/dailyChallenge.js`) derives a versioned seed from the
UTC date and starts the game with a fixed setup kept outside the ordinary
setup config. The first completed attempt of a date is recorded locally as the
official result (`src/store/dailyRecords.js`); later attempts are practice.
A shared leaderboard accepts the game's replay, and the server re-simulates it
with the same engine and `ai_default` to derive the score itself
(`src/game/verifyDailyReplay.js`, deployed from `server/daily-leaderboard/`).
See [Daily Conquest](DAILY_CONQUEST.md) for the rules and contracts.

## Arena, Tournament and Leaderboard

The three screens share a navigation bar in `App.jsx`. The page under it
scrolls independently. Arena and Tournament load `BotCompetition` on demand.
Its picker and the badges in `Leaderboard` use the ordered metadata in
`competitiveRoster.js`. The picker has no dependency on bot weights.

`useCompetition` starts a worker when the player starts a run. The ES module worker
validates each request before loading the selected bots from `competitiveBots.js`.
Vite keeps the three models in separate chunks. The worker fetches
the shared decoder alongside the selected models. The game uses the same URLs,
so the browser can cache them across modes.
The Node registry in `builtInBots.js` awaits all twelve bots at import, including Example,
Defensive, Expectimax, BC and PPO.

```
BotCompetition → useCompetition → competitionWorker
  → runCompetition → runArena, runRoundRobin or runSingleElimination
  → runMatch creates a seeded board and passes a sanitized BotState to each bot
  → the runner updates ratings, statistics and bot error counts
  → the worker reports progress, then sends standings and the last available replay
```

Browser runs keep compact actions for the last replay. They set
`recordHistory: false` and `retainMatches: false` to release earlier boards. The headless runners keep their existing default of returning
every match. Stop and navigation terminate an active worker. Messages from a
superseded run cannot replace the current result.

The published leaderboard loads `data/leaderboard.json`, then fetches an
individual recording only on Watch. The same checks used for linked replays
run before leaving the table. Changing tabs aborts pending requests.
Sorting any of the three tables preserves the original ranks and player badges.
In bot replays, the symbol identifies the competitor while the color follows
its assigned seat. The optional `metadata.competition` flag preserves that
distinction in shared links.

## Replays

The viewer uses the same board slot as map preview. It reconstructs seeded
actions without running bots or recording a second history. Snapshots every
50 actions support backward seeks. During normal playback only the next action
needs to run.

`replayOrigin` records the screen to return to. While watching a bot match,
`BotHub` stays mounted and hidden. Back restores the same results, sort order,
expanded matches, scroll position and focused control. Reopening a finished
game redraws the live board before the player can resume spectating.

Copy link embeds the recording in a URL fragment. At startup,
`src/controller/sharedReplay.js` limits the input to 1 MiB and 10,000 actions,
checks the board and player data and replays the moves through the engine.
Invalid links show a message on the title screen. Leaving a linked replay
removes its fragment and returns home. This path never submits a Daily score.

## Training data

With `recordTrajectory`, the match runner retains actions and terminal labels. It builds full observations only for an `onStep` consumer or during trajectory replay. Self-play can disable history copies with `recordHistory: false` and an explicit seed. See the [training pipeline](ml-bot/) for encoding and compatibility rules.

## Further reading

- [Bot Guide](BOT_GUIDE.md)
- [Game Rules](GAME_RULES.md)
- [Completed modernization and archived design notes](https://github.com/bigintersmind/dicewarsjs/tree/5e5a70d8ff0fcb2234454b55b37c9b1025729488/docs)
