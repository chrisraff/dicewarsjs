import { MAX_DICE, winProbability } from '../ai/diceOdds.js';
import { captureIncome } from '../ai/searchBoard.js';
import { DEFAULT_MAX_TURNS, STOCK_MAX } from '../engine/constants.js';
import { isStopMove } from './trajectoryExport.js';

// The JS inference loop consumes the columns used by each policy. v3 only
// appends columns to v2. Change the Python trainer and version together.
export const ENCODING_VERSION = 3;

export const SUPPORTED_ENCODING_VERSIONS = Object.freeze([2, 3]);

export const NODE_FEATURES = Object.freeze([
  'present', // 1 if a present area occupies this id; absent ids stay 0 (allAreas is pre-filtered upstream)
  'diceNorm', // dice / MAX_DICE
  'isMine', // owner === me
  'isEnemy', // present && owner !== me
  'isBorder', // BotState.isBorder (adjacent to a differently-owned area)
  'enemyNbrDiceMaxNorm', // v2: max dice among enemy neighbours / MAX_DICE (biggest incoming threat); 0 if none
  'enemyNbrFrac', // v2: enemy neighbours / total neighbours; 0 if isolated
  'degreeNorm', // v2: neighbour count / NEIGHBOR_DEGREE_NORM (connectivity / exposure)
  'ownerTerrFrac', // v3: owner's territories / board territories (how big the owner is)
  'ownerIncomeFrac', // v3: owner's largest connected group / board territories (their income)
  'ownerDiceFrac', // v3: owner's total dice / dice in play (their strength)
  'cutValueNorm', // v3: owner income lost if this node flips / board (my bridge to defend; their chain to cut)
  'myGainIfCapturedNorm', // v3: my income delta if I take this node / board (0 for my own nodes)
]);

export const PLAYER_FEATURES = Object.freeze([
  'isMe', // this seat is the acting (teacher) player
  'eliminated', // 1 if knocked out
  'territoriesFrac', // territories / total board territories
  'diceFrac', // totalDice / total dice in play
  'connectedFrac', // largestGroup / total board territories
  'stockNorm', // reinforcements / STOCK_MAX
  'turnsUntilActsNorm', // v3: turn-advances until this seat acts / (activePlayers-1); self & eliminated = 0
]);

export const BOARD_FEATURES = Object.freeze([
  'myDiceShare', // my totalDice / total dice in play
  'activeFrac', // activePlayers / totalPlayers
  'phaseEarly',
  'phaseMid',
  'phaseLate',
  'myStockNorm', // v3: my reinforcement stock / STOCK_MAX (duplicates my player-row stock past the mean-pool, like myDiceShare)
  'turnClockNorm', // completed player turns (not rounds) / DEFAULT_MAX_TURNS, capped at 1
]);

export const EDGE_FEATURES = Object.freeze([
  'winProb', // WIN_TABLE[attackerDice][defenderDice]
  'atkNorm', // attackerDice / MAX_DICE
  'defNorm', // defenderDice / MAX_DICE
  'isStop', // 1 for the STOP action, 0 for an attack
  'tgtRetakeThreatNorm', // v2: max enemy dice adjacent to `to` (excl. `from`) / MAX_DICE — current-board proxy for post-capture retaliation risk
  'srcVacateThreatNorm', // v2: max enemy dice among `from`'s OTHER neighbours (excl. `to`) / MAX_DICE — exposure left behind when the attacker empties to 1 die
  'tgtEnemyNbrFrac', // v2: enemy neighbours of `to` (excl. `from`) / its neighbour count — how surrounded the prize is
  'eliminatesDefender', // v3: 1 if capturing `to` removes its owner's last territory
  'defIncomeDeltaNorm', // v3: = to.cutValueNorm — income the defender's owner loses to this capture
  'myIncomeDeltaNorm', // v3: = to.myGainIfCapturedNorm — income I gain from this capture
]);

const PHASE_INDEX = Object.freeze({ early: 0, mid: 1, late: 2 });

// Territory degree can exceed eight. This is a scale, independent of the dice cap.
const NEIGHBOR_DEGREE_NORM = 8;

const STOP_EDGE = EDGE_FEATURES.map(name => (name === 'isStop' ? 1 : 0));

export function assertPolicyEncodingCompatible(policy, label) {
  if (!SUPPORTED_ENCODING_VERSIONS.includes(policy.encodingVersion)) {
    throw new Error(
      `${label}: policy encodingVersion ${policy.encodingVersion} not in supported set ` +
        `[${SUPPORTED_ENCODING_VERSIONS.join(', ')}] (encoder ENCODING_VERSION ${ENCODING_VERSION}) ` +
        `— retrain/re-export against a supported encoding.`
    );
  }
  const widths = [
    ['nodeFeatures', NODE_FEATURES.length],
    ['playerFeatures', PLAYER_FEATURES.length],
    ['boardFeatures', BOARD_FEATURES.length],
    ['edgeFeatures', EDGE_FEATURES.length],
  ];
  for (const [key, live] of widths) {
    const got = policy.config?.[key];
    if (got === undefined) continue; // genuinely absent → judged by version alone
    if (typeof got !== 'number' || !Number.isFinite(got)) {
      throw new Error(
        `${label}: policy config.${key} = ${got} is not a finite number — the export is ` +
          `corrupt (or hand-edited); refusing to guess its width.`
      );
    }
    if (got > live) {
      throw new Error(
        `${label}: policy config.${key} = ${got} exceeds the live encoder width ${live} — a ` +
          `wider-than-encoder net would read NaN. Re-export the policy or widen the encoder first.`
      );
    }
  }

  const { layers } = policy;
  if (layers) {
    const firstIn = head => layers[head]?.[0]?.w?.[0]?.length;
    const lastOut = head => layers[head]?.[layers[head].length - 1]?.b?.length;
    const nodeHidden = lastOut('nodeEncoder');
    const playerHidden = lastOut('playerEncoder');
    const ctxHidden = lastOut('context');
    const actuals = [
      ['nodeFeatures', firstIn('nodeEncoder'), NODE_FEATURES.length],
      ['playerFeatures', firstIn('playerEncoder'), PLAYER_FEATURES.length],
      // context input = [nodePool, playerPool, board] — board is the variable tail
      ['boardFeatures', firstIn('context') - nodeHidden - playerHidden, BOARD_FEATURES.length],
      // edgeHead input = [ctx, fromEmb, toEmb, edgeFeatures] — edge row is the tail
      ['edgeFeatures', firstIn('edgeHead') - ctxHidden - 2 * nodeHidden, EDGE_FEATURES.length],
    ];
    for (const [key, actual, live] of actuals) {
      if (Number.isFinite(actual) && actual > live) {
        throw new Error(
          `${label}: policy layers consume ${actual} ${key} columns (derived from the ` +
            `first-layer weight rows) but the live encoder emits only ${live} — the net would ` +
            `read NaN regardless of what config.${key} declares. Re-export against this encoder.`
        );
      }
    }
  }
}

function neighborStats(area, areaById, me, exceptId = -1) {
  let degree = 0;
  let enemyCount = 0;
  let enemyDiceMax = 0;
  for (const nbrId of area.neighbors) {
    if (nbrId === exceptId) continue;
    const nbr = areaById[nbrId];
    if (!nbr) continue; // absent neighbour (allAreas is pre-filtered, but stay safe)
    degree++;
    if (nbr.owner !== me) {
      enemyCount++;
      if (nbr.dice > enemyDiceMax) enemyDiceMax = nbr.dice;
    }
  }
  return { degree, enemyCount, enemyDiceMax };
}

// Strategist and the encoder share one graph calculation. Training fixes the
// number of rows, while live inference only needs rows up to the largest ID.
function buildSharedContext(obs, me, maxAreas = Infinity) {
  const ids = [];
  const owner = [];
  const dice = [];
  const neighbors = [];
  const areaById = [];
  for (const area of obs.allAreas) {
    const { id } = area;
    if (!Number.isInteger(id) || id < 0 || id >= maxAreas) {
      throw new Error(`encodeObservation: area id ${id} out of node range [0, ${maxAreas}).`);
    }
    ids.push(id);
    areaById[id] = area;
    owner[id] = area.owner;
    dice[id] = area.dice;
    neighbors[id] = area.neighbors;
  }
  const playerById = [];
  let totalDice = 0;
  for (const p of obs.players) {
    playerById[p.id] = p;
    totalDice += p.totalDice;
  }
  const { incomeGain, incomeLoss } = captureIncome({
    ids,
    neighbors,
    me,
    playerSlots: obs.players.length,
    initial: { owner, dice },
  });
  return {
    me,
    areaById,
    playerById,
    incomeGain,
    incomeLoss,
    terrDen: ids.length || 1,
    diceDen: totalDice || 1,
  };
}

function ownerOf(ctx, area) {
  const owner = ctx.playerById[area.owner];
  if (!owner) {
    throw new Error(
      `encodeObservation: area ${area.id} owner ${area.owner} is not among the step's ` +
        `${ctx.playerById.length} players.`
    );
  }
  return owner;
}

function attackEdgeFeatures(fromArea, toArea, ctx) {
  const { areaById, me, terrDen } = ctx;
  const tgt = neighborStats(toArea, areaById, me, fromArea.id); // `to`'s other neighbours
  const src = neighborStats(fromArea, areaById, me, toArea.id); // `from`'s other neighbours
  return [
    winProbability(fromArea.dice, toArea.dice),
    fromArea.dice / MAX_DICE,
    toArea.dice / MAX_DICE,
    0, // isStop
    tgt.enemyDiceMax / MAX_DICE,
    src.enemyDiceMax / MAX_DICE,
    tgt.degree ? tgt.enemyCount / tgt.degree : 0,
    ownerOf(ctx, toArea).territories === 1 ? 1 : 0, // eliminatesDefender
    ctx.incomeLoss(toArea.id) / terrDen, // defIncomeDeltaNorm (= to.cutValueNorm)
    ctx.incomeGain(toArea.id) / terrDen, // myIncomeDeltaNorm (= to.myGainIfCapturedNorm)
  ];
}

function encodeNodes(obs, maxAreas, ctx) {
  const { me, areaById, terrDen, diceDen } = ctx;
  const nodes = new Array(maxAreas);
  for (const area of obs.allAreas) {
    const isMine = area.owner === me ? 1 : 0;
    const s = neighborStats(area, areaById, me); // all present neighbours
    const owner = ownerOf(ctx, area);
    nodes[area.id] = [
      1, // present
      area.dice / MAX_DICE,
      isMine,
      isMine ? 0 : 1, // isEnemy (present here by construction, so !mine ⇒ enemy)
      area.isBorder ? 1 : 0,
      s.enemyDiceMax / MAX_DICE, // enemyNbrDiceMaxNorm
      s.degree ? s.enemyCount / s.degree : 0, // enemyNbrFrac
      s.degree / NEIGHBOR_DEGREE_NORM, // degreeNorm
      owner.territories / terrDen, // ownerTerrFrac
      owner.connectedTerritories / terrDen, // ownerIncomeFrac
      owner.totalDice / diceDen, // ownerDiceFrac
      ctx.incomeLoss(area.id) / terrDen, // cutValueNorm
      ctx.incomeGain(area.id) / terrDen, // myGainIfCapturedNorm
    ];
  }
  for (let id = 0; id < maxAreas; id++) nodes[id] ??= new Array(NODE_FEATURES.length).fill(0);
  return nodes;
}

function encodeGlobals(obs, ctx) {
  const { me, terrDen, diceDen } = ctx;

  if (typeof obs.activePlayers !== 'number' || typeof obs.totalPlayers !== 'number') {
    throw new Error(
      `encodeObservation: activePlayers/totalPlayers must be numbers (got ` +
        `${obs.activePlayers}/${obs.totalPlayers}) — BotState was built by hand without the ` +
        `sanitizer (createBotState).`
    );
  }
  if (typeof obs.turnsTaken !== 'number') {
    throw new Error(
      `encodeObservation: BotState has no turnsTaken — it predates the engine's ` +
        `completed-player-turn counter (StateManager) or was built by hand without ` +
        `the sanitizer (createBotState).`
    );
  }

  const turnDen = Math.max(obs.activePlayers - 1, 1);

  const players = obs.players.map(p => {
    if (typeof p.turnsUntilActs !== 'number') {
      throw new Error(
        `encodeObservation: player ${p.id} has no turnsUntilActs — BotState predates the ` +
          `v3 sanitizer (createBotState) or was built by hand without it.`
      );
    }
    return [
      p.id === me ? 1 : 0,
      p.eliminated ? 1 : 0,
      p.territories / terrDen,
      p.totalDice / diceDen,
      p.connectedTerritories / terrDen,
      p.reinforcements / STOCK_MAX,
      p.eliminated ? 0 : p.turnsUntilActs / turnDen, // turnsUntilActsNorm
    ];
  });

  const self = ctx.playerById[me];
  if (!self) {
    throw new Error(
      `encodeObservation: acting seat ${me} is not among the step's ${obs.players.length} players.`
    );
  }
  const myDice = self.totalDice;

  const phase = PHASE_INDEX[obs.gamePhase];
  if (!Number.isInteger(phase)) {
    throw new Error(
      `encodeObservation: unknown gamePhase "${obs.gamePhase}" (expected early|mid|late).`
    );
  }
  const board = [
    myDice / diceDen,
    obs.activePlayers / obs.totalPlayers,
    phase === PHASE_INDEX.early ? 1 : 0,
    phase === PHASE_INDEX.mid ? 1 : 0,
    phase === PHASE_INDEX.late ? 1 : 0,
    self.reinforcements / STOCK_MAX, // myStockNorm
    Math.min(obs.turnsTaken / DEFAULT_MAX_TURNS, 1),
  ];

  return { players, board };
}

function encodeActions(legalMoves, chosenMove, ctx) {
  const edges = [];
  const edgeIndex = [];
  let label = -1;
  const chosenIsStop = isStopMove(chosenMove);

  for (let i = 0; i < legalMoves.length; i++) {
    const move = legalMoves[i];
    if (isStopMove(move)) {
      edges.push(STOP_EDGE.slice());
      edgeIndex.push([0, 0]);
      if (chosenIsStop) label = i;
    } else {
      const fromArea = ctx.areaById[move.from];
      const toArea = ctx.areaById[move.to];
      if (!fromArea || !toArea) {
        throw new Error(
          `encodeObservation: legal move ${move.from}->${move.to} references an area absent from ` +
            `allAreas — cannot build its edge features.`
        );
      }
      edges.push(attackEdgeFeatures(fromArea, toArea, ctx));
      edgeIndex.push([move.from, move.to]);
      if (!chosenIsStop && move.from === chosenMove.from && move.to === chosenMove.to) {
        label = i;
      }
    }
  }

  if (label < 0) {
    throw new Error(
      `encodeObservation: chosenMove ${JSON.stringify(chosenMove)} not found in legalMoves ` +
        `(${legalMoves.length} entries) — cannot assign a BC label.`
    );
  }

  const mask = new Array(legalMoves.length).fill(1);
  return { edges, edgeIndex, mask, label };
}

function assertShapeContract(t, maxAreas, playerCount) {
  const checks = [
    ['nodes height', t.nodes.length, maxAreas],
    ['players height', t.players.length, playerCount],
    ['nodes width', t.nodes[0]?.length, NODE_FEATURES.length],
    ['players width', t.players[0]?.length, PLAYER_FEATURES.length],
    ['board width', t.board.length, BOARD_FEATURES.length],
    ['edges width', t.edges[0]?.length, EDGE_FEATURES.length],
  ];
  for (const [what, got, want] of checks) {
    if (got !== want) {
      throw new Error(
        `encodeObservation: ${what} ${got} ≠ expected ${want} — a row builder drifted from its ` +
          `feature-name array (or a dims mismatch); the packed tensor layout would be corrupt.`
      );
    }
  }
}

/** Zero-based rank, scaled from 1 (first) to 0 (last or unplaced). */
export function scaledPlacementFromRank(rank, playerCount) {
  return playerCount > 1 && rank >= 0 ? 1 - rank / (playerCount - 1) : 0;
}

/** Encode one recorded decision, its local action index and terminal labels. */
export function encodeStep(step, ctx) {
  const { maxAreas, playerCount, winner, placements } = ctx;
  const me = step.playerId;
  const obs = step.observation;

  if (obs.players.length !== playerCount) {
    throw new Error(
      `encodeObservation: step has ${obs.players.length} players but ctx.playerCount=${playerCount}.`
    );
  }

  const shared = buildSharedContext(obs, me, maxAreas);
  const nodes = encodeNodes(obs, maxAreas, shared);
  const { players, board } = encodeGlobals(obs, shared);
  const { edges, edgeIndex, mask, label } = encodeActions(step.legalMoves, step.chosenMove, shared);

  const placement = scaledPlacementFromRank(placements.indexOf(me), playerCount);

  assertShapeContract({ nodes, players, board, edges }, maxAreas, playerCount);

  return {
    playerId: me,
    turnNumber: step.turnNumber,
    nodes,
    players,
    board,
    edges,
    edgeIndex,
    mask,
    label,
    value: { won: winner === me ? 1 : 0, placement },
  };
}

// PPO frames specify a fixed height. Live policies pool only present rows,
// so they also work on larger maps. STOP always gathers from row zero.
export function encodeObservationForInference(botState, { maxAreas } = {}) {
  const me = botState.myPlayer;
  const shared = buildSharedContext(botState, me, maxAreas);
  const nodes = encodeNodes(botState, maxAreas ?? Math.max(1, shared.areaById.length), shared);
  const { players, board } = encodeGlobals(botState, shared);

  const edges = [];
  const edgeIndex = [];
  const moves = [];
  for (const area of botState.allAreas) {
    if (area.owner !== me || area.dice <= 1) continue;
    for (const adjId of area.neighbors) {
      const adj = shared.areaById[adjId];
      if (!adj || adj.owner === me) continue;
      edges.push(attackEdgeFeatures(area, adj, shared));
      edgeIndex.push([area.id, adj.id]);
      moves.push({ from: area.id, to: adj.id });
    }
  }
  // Trailing STOP — the legal set is exactly getValidMoves + STOP.
  edges.push(STOP_EDGE.slice());
  edgeIndex.push([0, 0]);
  moves.push(null);

  return { nodes, players, board, edges, edgeIndex, moves };
}

export function teacherSeatsOf(record, teacherName) {
  const seats = [];
  record.metadata.bots.forEach((name, seat) => {
    if (name.replace(/#\d+$/, '') === teacherName) seats.push(seat);
  });
  return seats;
}
