#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  deserializeTrajectory,
  replaySteps,
  OBSERVATION_SCHEMA_VERSION,
} from '../src/arena/trajectoryExport.js';
import {
  ENCODING_VERSION,
  NODE_FEATURES,
  PLAYER_FEATURES,
  BOARD_FEATURES,
  EDGE_FEATURES,
  encodeStep,
  teacherSeatsOf,
} from '../src/arena/encodeObservation.js';
import { cliArgs, integerArg, colors, cliError, ROOT, displayPath } from './lib/cli-args.mjs';

const args = cliArgs(['in', 'teacher', 'limit', 'out'], { switches: ['help'] });
if (args.help) {
  printHelp();
  process.exit(0);
}
const input = args.in;
if (!input) cliError('--in <corpus.jsonl> is required.');
const inPath = path.resolve(ROOT, input);
if (!fs.existsSync(inPath)) cliError(`Corpus not found: ${displayPath(inPath)}`);
const teacher = args.teacher ?? 'Lookahead';
const limit = integerArg(args, 'limit', Number.MAX_SAFE_INTEGER);
const base = path.basename(inPath).replace(/\.jsonl$/i, '');
const outDir = path.resolve(ROOT, args.out ?? path.join('data', 'selfplay', 'encoded', base));

console.log(
  `Corpus: ${displayPath(inPath)} · Teacher: ${teacher} · Output: ${displayPath(outDir)}`
);

// Write short contiguous batches. CSR offsets span batches, starting at zero.
const batch = {
  'nodes.f32': [],
  'players.f32': [],
  'board.f32': [],
  'edges.f32': [],
  'edge_index.i32': [],
  'edge_offsets.i32': [0],
  'labels.i32': [],
  'value.f32': [],
  'meta.i32': [],
};
let dims;
let games = 0;
let gamesWithTeacher = 0;
let steps = 0;
let totalEdges = 0;
const startTime = Date.now();
fs.mkdirSync(outDir, { recursive: true });
const stage = fs.mkdtempSync(path.join(outDir, '.encode-'));

function flush() {
  for (const [name, data] of Object.entries(batch)) {
    if (!data.length) continue;
    const ArrayType = name.endsWith('.f32') ? Float32Array : Int32Array;
    fs.writeFileSync(path.join(stage, name), new ArrayType(data), { flag: 'a' });
    data.length = 0;
  }
}

function encodeGame(record) {
  const { maxAreas, playerCount } = record.config;
  dims ??= { maxAreas, playerCount };
  if (dims.maxAreas !== maxAreas || dims.playerCount !== playerCount) {
    throw new Error(
      `dimension mismatch: ${dims.maxAreas}×${dims.playerCount}p and ${maxAreas}×${playerCount}p. Encode each field separately.`
    );
  }
  const seats = teacherSeatsOf(record, teacher);
  if (!seats.length) return;
  gamesWithTeacher++;
  const { winner, placements } = record.metadata;
  const ctx = { maxAreas, playerCount, winner, placements };
  for (const step of replaySteps(record, seats)) {
    const enc = encodeStep(step, ctx);
    for (const row of enc.nodes) batch['nodes.f32'].push(...row);
    for (const row of enc.players) batch['players.f32'].push(...row);
    batch['board.f32'].push(...enc.board);
    for (const row of enc.edges) batch['edges.f32'].push(...row);
    for (const row of enc.edgeIndex) batch['edge_index.i32'].push(...row);
    totalEdges += enc.edges.length;
    batch['edge_offsets.i32'].push(totalEdges);
    batch['labels.i32'].push(enc.label);
    batch['value.f32'].push(enc.value.won, enc.value.placement);
    batch['meta.i32'].push(games, enc.playerId, enc.turnNumber);
    steps++;
    if (steps % 128 === 0) flush();
  }
}

try {
  const lines = readline.createInterface({
    input: fs.createReadStream(inPath),
    crlfDelay: Infinity,
  });
  let lineNo = 0;
  for await (const line of lines) {
    lineNo++;
    if (!line.trim()) continue;
    let record;
    try {
      record = deserializeTrajectory(line);
      encodeGame(record);
    } catch (err) {
      const seed = record ? ` (seed ${record.config.seed})` : '';
      throw new Error(`Line ${lineNo}${seed}: ${err.message}`, { cause: err });
    }
    games++;
    if (games % 100 === 0) process.stdout.write(`\rGames: ${games} · teacher steps: ${steps}`);
    if (games >= limit) break;
  }
  if (!steps) throw new Error(`No teacher steps emitted for "${teacher}" in ${games} games.`);
  flush();
  const bytes = publish();
  const elapsed = (Date.now() - startTime) / 1000;
  console.log(
    `\n${games} games (${gamesWithTeacher} with a ${teacher} seat), ${steps} teacher steps, ${totalEdges} edges`
  );
  console.log(
    `${colors.green}Wrote ${(bytes / 1e6).toFixed(1)} MB of tensors + manifest.json in ${elapsed.toFixed(1)}s${colors.reset}`
  );
} catch (err) {
  console.error(`${colors.red}${err.message}${colors.reset}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

// A bad input must leave an earlier run intact. Once replacement begins,
// withhold the manifest until all nine verified files are in place.
function publish() {
  const manifest = {
    encodingVersion: ENCODING_VERSION,
    observationSchemaVersion: OBSERVATION_SCHEMA_VERSION,
    source: path.basename(inPath),
    teacher,
    counts: { games, gamesWithTeacher, steps, totalEdges },
    dims: {
      maxAreas: dims.maxAreas,
      playerCount: dims.playerCount,
      nodeFeatures: NODE_FEATURES.length,
      playerFeatures: PLAYER_FEATURES.length,
      boardFeatures: BOARD_FEATURES.length,
      edgeFeatures: EDGE_FEATURES.length,
    },
    featureNames: {
      node: NODE_FEATURES,
      player: PLAYER_FEATURES,
      board: BOARD_FEATURES,
      edge: EDGE_FEATURES,
    },
    byteOrder: 'little-endian',
    files: {
      'nodes.f32': { dtype: '<f4', shape: [steps, dims.maxAreas, NODE_FEATURES.length] },
      'players.f32': { dtype: '<f4', shape: [steps, dims.playerCount, PLAYER_FEATURES.length] },
      'board.f32': { dtype: '<f4', shape: [steps, BOARD_FEATURES.length] },
      'edges.f32': { dtype: '<f4', shape: [totalEdges, EDGE_FEATURES.length] },
      'edge_index.i32': { dtype: '<i4', shape: [totalEdges, 2] },
      'edge_offsets.i32': { dtype: '<i4', shape: [steps + 1] },
      'labels.i32': { dtype: '<i4', shape: [steps] },
      'value.f32': { dtype: '<f4', shape: [steps, 2] },
      'meta.i32': { dtype: '<i4', shape: [steps, 3] },
    },
    notes: [
      'Edges use a CSR layout: step i owns edge rows edge_offsets[i]:edge_offsets[i+1] ' +
        'in edges.f32 / edge_index.i32. edge_offsets has length steps+1, edge_offsets[0]=0.',
      'labels[i] is LOCAL to step i (0-based within its edge slice); the global row is ' +
        'edge_offsets[i] + labels[i]. The last edge of every step is STOP (edge feature isStop=1).',
      'edge_index rows are (fromId, toId) territory ids into the node tensor (gather); STOP is (0,0).',
      'value columns are (won, placement); placement is 1=first … 0=last, valid even when winner=null.',
      'meta columns are (gameIndex, playerId, turnNumber); gameIndex enumerates games read from the corpus.',
      'The action mask is implicit: every emitted edge is legal (the legal set is getValidMoves + STOP).',
    ],
  };
  let bytes = 0;
  for (const [name, { shape }] of Object.entries(manifest.files)) {
    const size = fs.statSync(path.join(stage, name)).size;
    if (size !== shape.reduce((a, b) => a * b, 4)) throw new Error(`Invalid tensor size: ${name}`);
    bytes += size;
  }
  const index = 'manifest.json';
  fs.writeFileSync(path.join(stage, index), `${JSON.stringify(manifest, null, 2)}\n`);
  fs.rmSync(path.join(outDir, index), { force: true });
  for (const name of [...Object.keys(manifest.files), index]) {
    fs.renameSync(path.join(stage, name), path.join(outDir, name));
  }
  return bytes;
}

function printHelp() {
  console.log(`Tensor-expansion pass — expand a lean self-play corpus to packed BC tensors (ML-bot Phase 2)

Usage:
  npm run encode-corpus -- --in <corpus.jsonl> [options]

Options:
  --in <path>       Lean trajectory corpus (.jsonl from scripts/selfplay.mjs) [required]
  --out <dir>       Output directory (default: data/selfplay/encoded/<corpus-basename>)
  --teacher <name>  Bot whose seat(s) to imitate (default: Lookahead; base name, #n stripped)
  --limit <n>       Encode only the first n games (dev runs)
  --help            Show this help

Output: a directory of little-endian packed blobs (nodes/players/board/edges/...) + a
manifest.json describing dtypes, shapes, the CSR edge layout, and feature-column names.
Load in Python via np.fromfile(path, dtype='<f4'|'<i4').reshape(manifest shape).`);
}
