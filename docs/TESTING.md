# Testing DiceWarsJS

Use `npx vitest run tests/engine/` or a single test path while iterating. Add `-t "name"` to filter by test name, or use `npm run test:watch`.

- `npm test` runs the whole suite. It shares a machine-wide lock with `npm run test:coverage` to avoid exhausting memory across worktrees. Run full checks from one process. Vitest caps workers at half the cores.
- `npm run test:coverage` writes the V8 report to `coverage/` and enforces the [configured thresholds](../vite.config.js).
- `npm run test:benchmark` checks legality and deterministic decisions for all twelve bots, then reports median time per decision. It runs outside coverage.
- The default suite exercises all four [PPO socket checks](CI_CD.md) against the live Node server.

For changes to the checkpoint scorer, see the [full 810-game acceptance check](ml-bot/STRENGTH_CURVE.md#acceptance-test-three-tiers). The standard suite runs the shorter integration check in CI and locally.

## Writing tests

Vitest supplies globals and defaults to Node. Start tests that use the DOM, canvas, storage or Preact with `// @vitest-environment jsdom`. See the [shared helpers](../tests/helpers/) and [mocks](../tests/mocks/).

Keep game failures reproducible with an explicit seed. Prefer observable outcomes such as a replay rebuilding the same board or an invalid attack leaving its input intact. Use a small board for a specific rule and a generated one for integration.

For a battle animation, put the store writes that clear a roll and start the next attack, turn or game over in the **same** `act()`. Preact batches these writes. Rendering the intermediate state can hide a dropped screen-reader announcement.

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

See the [Tabletop walkthrough](https://github.com/bigintersmind/dicewarsjs/blob/5e5a70d8ff0fcb2234454b55b37c9b1025729488/docs/playtest/tabletop.md) for reference screenshots.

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
