# Example Bots

These bots demonstrate the DiceWarsJS Bot SDK at increasing levels of complexity. Each one is a bare function body you can check and benchmark from the command line.

## Bots

| Bot                                  | Lines | Strategy                                                           |
| ------------------------------------ | ----- | ------------------------------------------------------------------ |
| [random-bot.js](random-bot.js)       | ~25   | Picks a random attack each turn. Simplest possible bot.            |
| [greedy-bot.js](greedy-bot.js)       | ~25   | Always attacks the weakest enemy neighbor.                         |
| [cautious-bot.js](cautious-bot.js)   | ~30   | Only attacks with strict dice advantage. Never takes risky fights. |
| [strategic-bot.js](strategic-bot.js) | ~65   | Adapts by game phase, prioritizes territory connection.            |

## How to Use

### Check and benchmark a bot

```bash
npm run validate-bot -- bots/<file>.js          # syntax, compilation and runtime checks
npm run validate-bot -- bots/<file>.js --test   # the same, plus a test match
npm run benchmark-bot -- bots/<file>.js         # timing, win rate, ELO and placement over 50 games
npm run benchmark-bot -- bots/<file>.js --games 200
```

### Rank the built-in bots

```bash
npm run arena
```

This runs the player-visible built-in bots for 100 games and prints an ELO ranking table. The in-game **Arena** and **Tournament** screens show the same bots; to see your own bot ranked against them, submit it as described in [Submitting your bot](../docs/BOT_GUIDE.md#submitting-your-bot).

## Write Your Own

See the [Bot Guide](../docs/BOT_GUIDE.md) for the full SDK reference, or start by copying one of these bots and modifying the strategy.

Your bot is a function body that receives a `state` parameter:

- `state.myAreas`: territories you own
- `state.allAreas`: all territories on the board
- `state.players`: all player stats
- Return `{ from, to }` to attack, or `null` to end your turn

## Submit Your Bot

- Open an issue using the **Bot Submission** template
- Or add your bot file here and open a PR
