import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { generateShard, resolveSeats } from '../../scripts/lib/selfplay-core.mjs';
import { deserializeTrajectory, trajectoryFromReplay } from '../../src/arena/trajectoryExport.js';
import { encodeStep } from '../../src/arena/encodeObservation.js';
import { scratchDir, runScript } from '../helpers/script.js';

const tmp = scratchDir();
const file = join(tmp, 'games.jsonl');
const out = join(tmp, 'encoded');
const cli = ['--in', file, '--out', out];
const read = name => readFileSync(join(out, name));

function play(names, seeds = [1]) {
  const lines = [];
  generateShard({ bots: resolveSeats(names), seeds, maxTurns: 80, write: s => lines.push(s) });
  return lines;
}
const names = ['Lookahead', 'Strategist', 'Lookahead', 'Defensive'];

it('packs every teacher decision, including duplicate seats, ragged edges and cross-batch offsets', () => {
  const lines = [
    ...play(['Default', 'Strategist', 'Default', 'Defensive']),
    ...play(names, [2, 3, 4]),
  ];
  writeFileSync(file, lines.join(''));
  runScript('encode-corpus', cli);
  const manifest = JSON.parse(read('manifest.json'));
  const expected = [];
  const offsets = [0];
  // Independent reference: fully replay the games, filter by seat afterwards.
  for (const [i, line] of lines.entries()) {
    const record = deserializeTrajectory(line);
    const ctx = { ...record.config, ...record.metadata };
    for (const step of trajectoryFromReplay(record)) {
      if (i === 0 || ![0, 2].includes(step.playerId)) continue;
      const enc = encodeStep(step, ctx);
      expected.push({ ...enc, game: i });
      offsets.push(offsets.at(-1) + enc.edges.length);
    }
  }
  expect(expected.length).toBeGreaterThan(128);
  expect(manifest).toMatchObject({
    encodingVersion: 3,
    teacher: 'Lookahead',
    dims: { playerCount: 4 },
    byteOrder: 'little-endian',
    counts: { games: 4, gamesWithTeacher: 3, steps: expected.length, totalEdges: offsets.at(-1) },
  });
  const columns = {
    'nodes.f32': expected.flatMap(e => e.nodes.flat()),
    'players.f32': expected.flatMap(e => e.players.flat()),
    'board.f32': expected.flatMap(e => e.board),
    'edges.f32': expected.flatMap(e => e.edges.flat()),
    'edge_index.i32': expected.flatMap(e => e.edgeIndex.flat()),
    'edge_offsets.i32': offsets,
    'labels.i32': expected.map(e => e.label),
    'value.f32': expected.flatMap(e => [e.value.won, e.value.placement]),
    'meta.i32': expected.flatMap(e => [e.game, e.playerId, e.turnNumber]),
  };
  for (const [name, values] of Object.entries(columns)) {
    const { dtype, shape } = manifest.files[name];
    const floats = name.endsWith('.f32');
    expect(dtype).toBe(floats ? '<f4' : '<i4');
    expect(shape.reduce((a, b) => a * b)).toBe(values.length);
    const typed = floats ? new Float32Array(values) : new Int32Array(values);
    expect({ [name]: read(name).equals(Buffer.from(typed.buffer)) }).toEqual({ [name]: true });
  }
});

it('rejects invalid input without truncating a previous export or leaving unfinished blobs', () => {
  expect(runScript('encode-corpus', [], 1).stderr).toMatch(/--in .* is required/);
  const [valid] = play(names);
  writeFileSync(file, `${valid}{`);
  runScript('encode-corpus', [...cli, '--limit', '1']);
  const files = () => Object.fromEntries(readdirSync(out).map(name => [name, read(name)]));
  const before = files();
  expect(runScript('encode-corpus', cli, 1).stderr).toMatch(/Line 2: .*malformed JSON/);
  expect(
    runScript('encode-corpus', [...cli, '--teacher', 'Unknown', '--limit', '1'], 1).stderr
  ).toMatch(/No teacher steps/);
  const [other] = play(['Default', 'Lookahead']);
  writeFileSync(file, valid + other);
  expect(runScript('encode-corpus', cli, 1).stderr).toMatch(/Line 2.*dimension mismatch/);
  expect(files()).toEqual(before);
});
