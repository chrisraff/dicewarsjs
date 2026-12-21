#!/usr/bin/env node
// Measure how often a bot passes while leading in mirror and mixed fields.
import { runMatch } from '../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../src/arena/builtInBots.js';
import { die, log, names, writeReport } from './lib/behavior-cli.mjs';
import { cliArgs, integerArg } from './lib/cli-args.mjs';

const args = cliArgs(['games', 'maxTurns', 'seats', 'field', 'dominant', 'bots'], {
  switches: ['json'],
});
const games = integerArg(args, 'games', 60);
const maxTurns = integerArg(args, 'maxTurns', 300);
const seats = integerArg(args, 'seats', 7, 2);
const fieldMode = args.field ?? 'self';
if (!['self', 'mixed', 'both'].includes(fieldMode)) die('--field must be self, mixed or both.');
const dominantShare = Number(args.dominant ?? 0.4);
if (!(dominantShare >= 0 && dominantShare <= 1)) die('--dominant must be in [0, 1].');
const byName = new Map(BUILT_IN_BOTS.map(b => [b.name, b]));
const defaultBots = [
  'Example',
  'Default',
  'Defensive',
  'Adaptive',
  'Strategist',
  'Lookahead',
  'Expectimax',
  'Conqueror',
  'Blitz',
  'Survivor',
];
const botNames = args.bots ? names(args.bots) : defaultBots;
if (!botNames.length) die('--bots needs at least one bot.');
for (const n of botNames) {
  if (!byName.has(n)) die(`Unknown bot "${n}". Available: ${[...byName.keys()].join(', ')}`);
}

const OPPONENT_POOL = [
  'Lookahead',
  'Expectimax',
  'Strategist',
  'Adaptive',
  'Default',
  'Defensive',
  'Conqueror',
];

// The mixed probe moves just the profiled seat, keeping opponents in pool order.
function buildFields(name, mirror) {
  const bot = byName.get(name);
  if (mirror)
    return [Array.from({ length: seats }, (_, i) => ({ name: `${name}#${i}`, fn: bot.fn }))];
  const opponents = OPPONENT_POOL.filter(n => n !== name)
    .slice(0, seats - 1)
    .map(n => byName.get(n));
  if (opponents.length < seats - 1) {
    throw new Error(
      `OPPONENT_POOL too small: need ${seats - 1} opponents for "${name}" but only ${opponents.length} available. Add more distinct bots to OPPONENT_POOL.`
    );
  }
  return Array.from({ length: seats }, (_, i) => [
    ...opponents.slice(0, i),
    bot,
    ...opponents.slice(i),
  ]);
}

function probeBot(name, mode) {
  const mirror = mode === 'self';
  const fields = buildFields(name, mirror);
  const agg = {
    name,
    mode,
    games: 0,
    stalemates: 0,
    wins: 0,
    turnSum: 0,
    activeTurns: 0,
    passTurns: 0,
    attacks: 0,
    leaderTurns: 0,
    leaderPassTurns: 0,
    dominantTurns: 0,
    dominantPassTurns: 0,
    endgameLeadTurns: 0,
    endgameLeadPassTurns: 0,
    leaderAtStalemateIsBot: 0,
  };

  // Every seat contributes in a mirror. In mixed games only the profiled
  // seat contributes. Post-turn leadership requires a strict plurality.
  for (let game = 0; game < games; game++) {
    for (const [seat, bots] of fields.entries()) {
      const seed = game * 100003 + seat * 7 + 17;
      const result = runMatch({
        bots,
        seed,
        maxTurns,
        recordHistory: false,
        onTurn(_turn, { players }, actor, attacks) {
          if (!mirror && actor !== seat) return;
          const own = players[actor].territoryCount;
          let total = 0;
          let maxOther = 0;
          let active = 0;
          for (const p of players) {
            if (p.eliminated) continue;
            total += p.territoryCount;
            active++;
            if (p.id !== actor) maxOther = Math.max(maxOther, p.territoryCount);
          }
          const pass = attacks === 0;
          agg.activeTurns++;
          agg.attacks += attacks;
          if (pass) agg.passTurns++;
          if (own > maxOther) {
            agg.leaderTurns++;
            if (pass) agg.leaderPassTurns++;
            if (active <= 3) {
              agg.endgameLeadTurns++;
              if (pass) agg.endgameLeadPassTurns++;
            }
          }
          if ((total ? own / total : 0) >= dominantShare) {
            agg.dominantTurns++;
            if (pass) agg.dominantPassTurns++;
          }
        },
      });
      agg.games++;
      agg.turnSum += result.turnCount;
      if (result.winner === null) {
        agg.stalemates++;
        // Stalemates credit the first seat tied for most territory.
        let leader;
        for (const p of result.finalState.players) {
          if (!p.eliminated && (!leader || p.territoryCount > leader.territoryCount)) leader = p;
        }
        if (leader && (mirror || leader.id === seat)) agg.leaderAtStalemateIsBot++;
      } else if (mirror || result.winner === seat) agg.wins++;
    }
  }
  return agg;
}

const div = (a, b) => (b > 0 ? a / b : null);
const pct = x => (x == null ? '—' : `${(x * 100).toFixed(1)}%`);
const num = (x, d = 2) => (x == null ? '—' : x.toFixed(d));

function summarize(a) {
  return {
    name: a.name,
    mode: a.mode,
    games: a.games,
    leaderTurns: a.leaderTurns,
    dominantTurns: a.dominantTurns,
    endgameLeadTurns: a.endgameLeadTurns,
    stalemateRate: div(a.stalemates, a.games),
    leadPassRate: div(a.leaderPassTurns, a.leaderTurns),
    dominantPassRate: div(a.dominantPassTurns, a.dominantTurns),
    endgameLeadPassRate: div(a.endgameLeadPassTurns, a.endgameLeadTurns),
    passRate: div(a.passTurns, a.activeTurns),
    aggression: div(a.attacks, a.activeTurns),
    winRate: div(a.wins, a.games),
    meanTurns: div(a.turnSum, a.games),
    stallOwnerShare: div(a.leaderAtStalemateIsBot, a.stalemates),
    raw: a,
  };
}

function runField(mode) {
  const rotations = mode === 'self' ? 1 : seats;
  log(
    `\n=== ${mode.toUpperCase()} field — ${seats} seats, ${games} seeds × ${rotations} rot = ` +
      `${games * rotations} games/bot, maxTurns=${maxTurns}, dominant>=${(dominantShare * 100).toFixed(0)}% ===`
  );
  if (mode === 'mixed') log(`opponent pool: ${OPPONENT_POOL.join(', ')}`);
  const rows = [];
  for (const name of botNames) {
    const t0 = Date.now();
    const r = summarize(probeBot(name, mode));
    rows.push(r);
    log(
      `  ${name.padEnd(12)} ${((Date.now() - t0) / 1000).toFixed(1)}s  ` +
        `stalemate ${pct(r.stalemateRate)}, leadPass ${pct(r.leadPassRate)} (n=${r.leaderTurns})`
    );
  }
  rows.sort((x, y) => (y.leadPassRate ?? -1) - (x.leadPassRate ?? -1));
  const row = (name, ...values) => log(name.padEnd(12) + values.map(v => v.padStart(11)).join(''));
  log('');
  row(
    'Bot',
    'stalemate%',
    'leadPass%',
    'domPass%',
    'endgLeadP%',
    'pass%',
    'aggr/turn',
    'win%',
    'turns'
  );
  log('-'.repeat(12 + 8 * 11));
  for (const r of rows) {
    row(
      r.name,
      pct(r.stalemateRate),
      pct(r.leadPassRate),
      pct(r.dominantPassRate),
      pct(r.endgameLeadPassRate),
      pct(r.passRate),
      num(r.aggression),
      pct(r.winRate),
      num(r.meanTurns, 0)
    );
  }
  return rows;
}

log(`Turtle-from-winning-position probe — bots: ${botNames.join(', ')}`);
const start = Date.now();
const modes = fieldMode === 'both' ? ['mixed', 'self'] : [fieldMode];
const out = {};
for (const m of modes) out[m] = runField(m);
log(`\nTotal ${((Date.now() - start) / 1000).toFixed(1)}s`);
if (args.json)
  writeReport({
    config: { fieldMode, seats, games, maxTurns, dominantShare, opponentPool: OPPONENT_POOL },
    fields: out,
  });
