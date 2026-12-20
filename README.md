# DiceWarsJS

A browser-based territory conquest game played on a hexagonal grid. Players (human or AI) roll dice to attack adjacent territories. The last player standing wins.

[**Play the game online**](https://bigintersmind.github.io/dicewarsjs/)

Built on the original [Dice Wars](https://www.gamedesign.jp/games/dicewars/) by GameDesign.jp and [Chris Raff's fork](https://github.com/chrisraff/dicewarsjs) that added support for custom AIs.

## Features

- **New game.** Choose 2–8 players, a map size and a difficulty. Select **Preview map** to see your color, territory count and place in the turn order. **New map** rerolls the board. **Back** returns to setup. Choose **Play** to begin.
- **Daily Conquest.** One board a day for everyone: four players, a small map, Standard opponents, and the same dice for every player. Your first completed attempt is the one that counts; post it to the day's leaderboard, share the result, keep your streak going, then practice the same board as often as you like. A new board arrives at midnight UTC.
- **Dice style.** Auto shows up to two stacks of four dice per territory. Every die on the board is the same size, and stacks grow from fixed bases. On small screens or crowded maps, Auto shows each total on one angled die. Choose **Stacks**, **Angled**, **Face-on** or **Number** in Settings to keep the same view at every size, except that Stacks falls back to angled counts when no stack layout fits the map.
- **Preview an attack.** Choose one of your stacks with at least two dice, then a neighboring enemy. The panel below the board shows both dice counts, your exact chance of winning rounded for display, and how many dice a win would earn at turn end. Select another enemy to compare. Select the same target again or choose **Roll dice** to attack. For button-only confirmation, turn off **Reselect target to roll** in Settings. Ties go to the defender.
- **Return home.** Select the **Dice Wars** logo during a game to open the quit confirmation. Choose **Keep playing** to stay in the game.
- **Zoom on a phone.** Pinch to read the map or move around the enlarged board. A pinch or drag on a previewed enemy leaves the attack ready for a deliberate tap.
- **See your supply line.** Select **Largest group** to see which territories earn reinforcements. Each connected land in that group earns one die. Open the turn order for every player's land, group size and stock. After the match, a campaign report shows your turns, attacks won and a territory chart.
- **Try again.** Restart an ordinary game on the same starting board, dice and turn order.
- **Play or spectate.** Face AI opponents yourself, or choose **AI vs AI** in the footer and **Watch** on the preview to see the bots play your setup.
- **Choose your opponents.** Pick a difficulty (Easy/Standard/Hard), or open **Custom** to pick a bot for each seat. You can choose community bots or use the same bot twice. Choose **Apply** to keep your picks or close the dialog to discard them.
- **Tilt the dice your way.** Custom mode has an optional luck handicap: Normal, Lucky, or Very lucky. Your seat rolls extra dice and drops as many of the lowest as it added, attacking and defending. The presets always roll fair dice.
- **Built-in rulebook.** Open **How to play** from the home screen, during a game or after a loss or draw.
- **Board hints and connections.** Dotted outlines show playable stacks and targets. Solid lines show connected lands. Dashed gold links show what a capture would connect. Toggle **Board hints** and **Show connections** separately in Settings.
- **Keyboard play.** Tab through your territories and eligible targets, or use the arrows to move to a neighbor. Enter or Space selects a stack or previews a target. Press again on the previewed target to attack, or Tab to **Roll dice** and press Enter. If Tab skips buttons on your Mac, use Option-Tab. Escape, Clear or a click on water closes the group view first, then cancels the selection. E ends your turn.
- **Configurable map size.** Small (20×24), Medium (28×32, default) or Large (36×40), chosen before each game.
- **Bot SDK.** Write a bot in a single function and compete in the arena.
- **Arena.** Choose at least two bots and compare their Elo ratings and win rates over a series of games. Stop a run at any time or watch the last game when it finishes.
- **Tournament.** Play all selected bots together in round robin, or pair them up for elimination. The bracket decides who wins elimination. The standings show points across games.
- **Leaderboard.** Sort published results by tapping a column heading. Expand a notable match to see who played, then choose **Watch**. **Back** restores your spot in the list.
- **Replays.** Open **History** after a game to step through the action, jump to a position or watch at up to 8× speed. Choose **Copy link** to share a recording.
- **Nine built-in opponents.** Custom games include the two Easy bots and the seven competitors available in Arena and Tournament.
- **PixiJS rendering.** WebGL-accelerated hex grid with dice animations.
- **Mobile-friendly.** Responsive layout with touch support.

## Quick start

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

## Write a bot

A bot is a function that looks at the board and decides what to attack:

```javascript
// Find your strongest border territory with a weak neighbor, and attack
const myBorders = state.myAreas.filter(a => a.dice > 1 && a.isBorder);

for (const area of myBorders) {
  const enemies = area.neighbors
    .map(id => state.allAreas.find(a => a.id === id))
    .filter(a => a && a.owner !== state.myPlayer);

  const weakest = enemies.sort((a, b) => a.dice - b.dice)[0];
  if (weakest && area.dice > weakest.dice) {
    return { from: area.id, to: weakest.id };
  }
}

return null; // end turn
```

- Return `{ from, to }` to attack an adjacent enemy territory
- Return `null` to end your turn
- Your function is called repeatedly until you end your turn

See the [Bot Guide](docs/BOT_GUIDE.md) for the full SDK reference and the [`bots/`](bots/) directory for example bots at different complexity levels.

### Test your bot

Test and benchmark your bot from the command line:

```bash
npm run validate-bot -- bots/my-bot.js   # check syntax + runtime
npm run benchmark-bot -- bots/my-bot.js  # win rate, ELO, placement
npm run arena                            # 100 games, all built-in bots
npm run arena -- --games 50              # 50 games
npm run arena -- --bots Default,Adaptive # specific bots
```

To enter the **daily online tournament** with ELO rankings, submit your bot via GitHub. See [Submitting your bot](docs/BOT_GUIDE.md#submitting-your-bot).

## Available scripts

```bash
npm run dev             # Start dev server (port 3000)
npm run build           # Production build
npm run preview         # Preview production build

npm test                # Run all tests
npm run test:watch      # Tests in watch mode
npm run test:coverage   # Coverage report
npm run test:benchmark  # AI benchmark tests

npm run lint            # Check linting
npm run lint:fix        # Auto-fix lint issues
npm run format          # Format with Prettier
npm run format:check    # Check formatting

npm run arena           # Run bot arena from CLI
npm run benchmark       # Run AI strategy benchmarks
```

## Project architecture

```
src/
├── engine/       Pure game logic (state, battles, maps, turns), no DOM
├── game/         Daily board recipe, campaign journal, share text, replay verifier
├── renderer/     PixiJS rendering (hex grid, dice, animations)
├── ui/           Preact components (screens, HUD, overlays)
├── arena/        Bot SDK (validation, execution, tournaments, ELO, replays)
├── ai/           AI bots: picker roster (3 personas + 6 heuristics), difficulty-mode presets, hidden dev-only bots (PPO/BC, Expectimax)
├── store/        Observable GameStore (pub/sub shared state)
├── controller/   GameController (game loop orchestrator)
├── audio/        Web Audio sound manager
└── utils/        Game configuration: map-size presets
```

See [Architecture](docs/ARCHITECTURE.md) for how data flows through the system.

## AI strategies

| Bot                                 | Strategy                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Example** (`ai_example.js`)       | Simple implementation to learn from _(picker-only: Easy-mode ingredient, off competitive surfaces)_           |
| **Default** (`ai_default.js`)       | Original game's balanced AI                                                                                   |
| **Defensive** (`ai_defensive.js`)   | Prioritizes protecting vulnerable territories _(picker-only: Easy-mode ingredient, off competitive surfaces)_ |
| **Adaptive** (`ai_adaptive.js`)     | Adjusts strategy based on game state                                                                          |
| **Strategist** (`ai_strategist.js`) | Exact expected value using odds and income                                                                    |
| **Lookahead** (`ai_lookahead.js`)   | Shallow expectimax over win/loss branches                                                                     |
| **Expectimax** (`ai_expectimax.js`) | Chance-node expectimax over the exact battle distribution _(dev-only, hidden)_                                |
| **Conqueror** (`ai_conqueror.js`)   | Balanced self-play net, plays the long game (strongest head-to-head)                                          |
| **Blitz** (`ai_blitz.js`)           | Aggressive self-play net, ends games fast (most outright wins in the bot field)                               |
| **Survivor** (`ai_survivor.js`)     | Patient self-play net, outlasts rivals (best average placement in the bot field)                              |
| _PPO / BC_ (dev-only)               | Internal training nets, hidden from players (eval harness)                                                    |

> Players face a difficulty ladder (#167). **Easy** is led by Basic and Defensive (Basic is the `ai_example` stub). **Standard**, the default, puts the original game's AI in every seat. **Hard** is led by the self-play personas, the strongest roster. **Custom** lets you pick any bot per seat. The competitive surfaces (Arena, Tournament, the online leaderboard) keep a curated 7-bot roster, strongest first: Conqueror, Blitz, Survivor, Lookahead, Strategist, Adaptive, Default. Basic and Defensive appear only in the game-setup picker, Expectimax stays dev-only, and all three remain reachable by name from the CLI (`--bots`).
>
> Custom also offers **Your luck** (#179), a dice setting for your seat: **Normal** (fair dice), **Lucky**, or **Very lucky**. On the lucky rungs your seat rolls one or two extra dice and drops that many of the lowest, both attacking and defending. The Easy/Standard/Hard presets always mean fair dice, and picking one puts the rung back to Normal. To keep the Hard opponents and still win, pick **Hard**, then **Custom** (which keeps the Hard lineup), then a luck rung, then **Apply**. The kept dice are the ones the animation shows, ties still go to the defender, and the setting is recorded in the replay. It is always off for AI-vs-AI games and on every competitive surface. See [docs/GAME_RULES.md](docs/GAME_RULES.md#luck-handicap-advantage-dice).
>
> **Strategist** and **Lookahead** are the strongest _heuristic_ built-in bots, each authored by an AI coding assistant: Strategist by Claude Opus 4.8 and Lookahead by GPT-5.5. The names describe their technique (expected-value scoring vs. shallow search) rather than the tool that wrote them.
>
> The self-play personas are the playable side of the [ML-bot initiative](docs/ml-bot/). **Expectimax** is the initiative's search-first baseline: a depth-2 chance-node search that scores the positions resulting from each attack's win/loss outcomes, weighted by exact dice odds. It has been hidden from players since the #164 roster trim but kept for the dev harness. **Conqueror**, **Blitz**, and **Survivor** are neural nets trained by self-play reinforcement learning against a league of opponents; all three beat Lookahead head-to-head. Measured in the shipped six-bot field (the #157 fresh-seed matrix), each owns a different crown: Blitz has the most outright wins (35%), Survivor the best average placement (top-2 in over half its games), and Conqueror the head-to-head title. Win-rate rank is field-dependent, so there is no single "strongest" ordering, and the picker copy says which claim each bot actually holds. All three share the same in-browser forward pass and differ in their training recipe. Conqueror plays balanced to win; trained from scratch on the richer v3 board encoding, it is the strongest net head-to-head. Blitz, fine-tuned from Conqueror on a short reward horizon, presses to finish games fast. Survivor is trained for placement and outlasts the field even from losing positions. The internal PPO and BC nets this roster grew out of stay in the repo as the dev eval-harness baseline but are hidden from players. "PPO" is an internal training name, and Conqueror shipped those weights under a friendlier name until its own v3 net replaced them. See [docs/ml-bot/](docs/ml-bot/) for the full story.

## Documentation

- [Tabletop walkthrough](docs/playtest/tabletop.md) with desktop and phone screenshots
- [Bot Guide](docs/BOT_GUIDE.md): how to write a bot, full SDK reference
- [Game Rules](docs/GAME_RULES.md): how the game works
- [Daily Conquest](docs/DAILY_CONQUEST.md): the daily board, one scored attempt, streaks, the leaderboard, and campaign reports
- [Architecture](docs/ARCHITECTURE.md): codebase organization and data flow
- [Modernization Roadmap](docs/MODERNIZATION_ROADMAP.md): project vision and phase plan
- [AI Strategies](docs/ai-strategies/README.md): detailed AI strategy patterns
- [AI Developer Guide](docs/ai/DEVELOPER_GUIDE.md): writing a custom AI (interface, game state, strategy patterns)
- [Code Style](docs/CODE_STYLE.md): coding standards
- [Testing Strategy](docs/TESTING.md): testing approach

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for setup instructions, conventions, and how to submit a bot.

The easiest way to contribute is to [write a bot](docs/BOT_GUIDE.md) and share it.

## License

[MIT](LICENSE)

The board uses [Lilita One](public/licenses/lilita-one-OFL.txt) and [Nunito Sans](public/licenses/nunito-sans-OFL.txt) under the SIL Open Font License 1.1. The build includes both notices in `licenses/`.

## Acknowledgments

- Original game design by [GameDesign.jp](https://www.gamedesign.jp/games/dicewars/)
- Initial JavaScript implementation by [Chris Raff](https://github.com/chrisraff/dicewarsjs)
