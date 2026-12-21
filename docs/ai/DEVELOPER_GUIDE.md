# Built-in opponents

For a community bot, start with the [Bot Guide](../BOT_GUIDE.md). It covers the public `BotState` interface, example strategies and submissions. This guide covers changing the game itself.

## Choosing an example

- **Basic** (`ai_example.js`) chooses a random weaker neighbor. **Defensive** protects exposed territories. Together they form Easy.
- **Balanced** (`ai_default.js`) is the original AI. It targets a dominant seat and plays every Standard opponent, including Daily Conquest. Changes affect verification of recorded Daily games.
- **Adaptive** adjusts its priorities as the game progresses. **Strategist** (Claude Opus 4.8) scores attacks by expected income and risk. **Lookahead** (GPT-5.5) searches win and loss branches using exact dice odds.
- **Conqueror**, **Blitz** and **Survivor** are the Hard lineup. They share a forward pass and use different self-play weights for balanced play, speed and placement. [Training and evaluation](../ml-bot/) also use three hidden baselines, Expectimax, BC and PPO.

## Move contracts

Arena bots return `{ from, to }` from the legal moves in `state`, or `null` to end the turn. The engine calls the bot again with a fresh view after each attack. Use `state.random()` even for tie breaks. Global randomness breaks same-seed comparisons.

The older heuristics read a mutable view in [legacyView.js](../../src/engine/legacyView.js). `game.get_pn()` returns the acting seat. Scan `game.adat` from index 1 to `game.AREA_MAX - 1`, skipping entries with zero `size`. A source needs `arm` equal to your seat and at least two `dice`. A target must belong to another seat and have `source.join[targetId]` set. `game.player[seat]` provides territory count (`area_c`), dice (`dice_c`), largest group (`area_tc`) and reserve (`stock`). Use `game.random()`. To attack, set `game.area_from` and `game.area_to`. Return 0 to stop.

Keep simulations private. Restore any temporary changes before returning, including on errors. A decision must be independent of earlier games in the same process. An attack against equal or stronger dice can be a valid strategy.

## Registering a strategy

1. Put the implementation in [src/ai](../../src/ai/). For the picker, add a lazy loader and an entry in [aiConfig.js](../../src/ai/aiConfig.js). Wrap a BotState implementation with `adaptModernBot` here. Keep implementations and weights out of the initial setup bundle.
2. Set picker visibility with `hidden` in that entry. Update [difficultyModes.js](../../src/ai/difficultyModes.js) only for a preset change.
3. Competitive visibility is independent. Add metadata in [competitiveRoster.js](../../src/arena/competitiveRoster.js) and a loader for each visible competitor in [competitiveBots.js](../../src/arena/competitiveBots.js). Register game-object strategies under `legacyBots` and BotState strategies under `modernBots`. The picker shares those loaders. The `persona` flag controls evaluation eligibility. Bind hidden evaluation bots in [builtInBots.js](../../src/arena/builtInBots.js), which loads the complete field for Node.
4. Check legal attacks, turn termination, deterministic choices, seat order and roster visibility. Run `npx vitest run tests/ai tests/arena` and `npm run test:benchmark`. Compare strength across seeds with `npm run arena:sweep`.

## Reproducing a game

Run from the repository root in an ES module. The array assigns one function per player, independent of turn order.

```js
import { simulateGame } from './src/engine/index.js';
import { getAIImplementation } from './src/ai/aiConfig.js';

const aiAssignments = await Promise.all(['ai_default', 'ai_lookahead'].map(getAIImplementation));
const result = simulateGame({ config: { playerCount: 2 }, aiAssignments, seed: 42 });
console.log(result.winner, result.turnCount);
```

The [original strategy notebook](https://github.com/bigintersmind/dicewarsjs/tree/5e5a70d8ff0fcb2234454b55b37c9b1025729488/docs/ai-strategies) preserves the earlier worked examples and search analyses. Check the current interfaces above before reusing a snippet.
