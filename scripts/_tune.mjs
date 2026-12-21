#!/usr/bin/env node
// Screen Expectimax parameters before running the seat-balanced baseline.
// node scripts/_tune.mjs --games 600 --seed 1 --configs '[{},{"baseThreshold":1.5}]'
import { cliArgs, integerArg } from './lib/cli-args.mjs';
import { signTest } from './lib/stats.mjs';
import { runArena } from '../src/arena/arenaRunner.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { makeExpectimax } from '../src/ai/ai_expectimax.js';
import { adaptLegacyBot } from '../src/arena/legacyBotAdapter.js';

const args = cliArgs(['seed', 'games', 'configs']);
const games = integerArg(args, 'games', 600);
const baseSeed = integerArg(args, 'seed', 1, Number.MIN_SAFE_INTEGER);
let configs;
try {
  configs = JSON.parse(args.configs ?? '[{}]');
} catch (e) {
  throw new Error(`--configs must be valid JSON: ${e.message}`);
}

function summarize({ candBetter, refBetter }) {
  const { z, p } = signTest(candBetter, refBetter);
  const n = candBetter + refBetter;
  return {
    candBetter,
    refBetter,
    rate: n ? +((candBetter / n) * 100).toFixed(1) : 0,
    z: +z.toFixed(2),
    p: +p.toExponential(2),
  };
}

function evalConfig(cfg) {
  const candFn = adaptLegacyBot(makeExpectimax(cfg), 'Expectimax');
  const field = BUILT_IN_BOTS.map(b =>
    b.name === 'Expectimax' ? { name: 'Expectimax', fn: candFn } : { name: b.name, fn: b.fn }
  );
  const comparisons = ['Strategist', 'Lookahead'].map(name => ({
    name,
    candBetter: 0,
    refBetter: 0,
  }));
  const res = runArena({
    bots: field,
    gameCount: games,
    baseSeed,
    recordHistory: false,
    retainMatches: false,
    onGameComplete(_, match) {
      if (!match) return;
      const place = name => match.botStats.find(b => b.name === name).placement;
      const candidate = place('Expectimax');
      for (const tally of comparisons) {
        const ref = place(tally.name);
        if (candidate < ref) tally.candBetter++;
        if (candidate > ref) tally.refBetter++;
      }
    },
  });
  const findBot = name => {
    const b = res.bots.find(x => x.name === name);
    if (!b) throw new Error(`reference bot "${name}" not in arena field (built-in bots changed?)`);
    return b;
  };
  const cand = findBot('Expectimax');
  const strat = findBot('Strategist');
  const look = findBot('Lookahead');

  const [vsStrat, vsLook] = comparisons.map(summarize);
  // Only a complete sample can produce a positive verdict.
  const clean = !res.aborted && res.failedGames === 0;

  return {
    cfg,
    candWin: +((cand.wins / cand.gamesPlayed) * 100).toFixed(2),
    stratWin: +((strat.wins / strat.gamesPlayed) * 100).toFixed(2),
    lookWin: +((look.wins / look.gamesPlayed) * 100).toFixed(2),
    candElo: Math.round(cand.elo),
    stratElo: Math.round(strat.elo),
    lookElo: Math.round(look.elo),
    // paired vs Strategist (secondary reference)
    pairedWinRate: vsStrat.rate,
    z: vsStrat.z,
    p: vsStrat.p,
    // paired vs Lookahead (the bar, D-7)
    pairedVsLook: vsLook.rate,
    zLook: vsLook.z,
    pLook: vsLook.p,
    beatsStrat: vsStrat.candBetter > vsStrat.refBetter && vsStrat.p < 0.05 && clean,
    beatsLook:
      vsLook.candBetter > vsLook.refBetter && vsLook.p < 0.05 && cand.wins > look.wins && clean,
    failedGames: res.failedGames,
    aborted: res.aborted,
    games: res.totalGames,
  };
}

const out = configs.map(evalConfig);
for (const r of out) {
  if (r.aborted || r.failedGames > 0) {
    process.stderr.write(
      `WARNING: ${r.failedGames} game(s) failed${r.aborted ? ' — RUN ABORTED' : ''}; ` +
        `stats below are from ${r.games} surviving game(s) only for ${JSON.stringify(r.cfg)}\n`
    );
  }
  process.stderr.write(
    `cand ${String(r.candWin).padStart(5)}%  look ${String(r.lookWin).padStart(5)}%  strat ${String(r.stratWin).padStart(5)}%  ` +
      `vsLook ${String(r.pairedVsLook).padStart(5)}% (p=${r.pLook})  ${r.beatsLook ? 'BEATS-LOOK' : r.beatsStrat ? 'beats-strat' : '----------'}  ${JSON.stringify(r.cfg)}\n`
  );
}
console.log(JSON.stringify(out));
