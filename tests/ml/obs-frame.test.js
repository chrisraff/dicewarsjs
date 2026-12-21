import { ENCODING_VERSION } from '../../src/arena/encodeObservation.js';
import { buildObsFrame, serializeObsFrame, parseObsFrame } from '../../scripts/lib/obs-frame.mjs';
import { observation } from './ppo-env-fixture.js';

const { botState, encoded, maxAreas } = observation();
const meta = { terminal: 1, winner: 3, won: 1, truncated: 1, placement: 0.75 };
const frame = buildObsFrame({ encoded, botState, maxAreas, ...meta });

it('round-trips a real board byte-for-byte with f32 features and exact integer indices', () => {
  const bytes = serializeObsFrame(frame);
  // The server transfers this backing buffer directly to the socket worker.
  expect(bytes.byteOffset).toBe(0);
  expect(bytes.buffer.byteLength).toBe(bytes.byteLength);
  const parsed = parseObsFrame(bytes);
  expect(parsed).toMatchObject({
    ...meta,
    magic: 0x44574f42,
    encodingVersion: ENCODING_VERSION,
    maxAreas,
    playerCount: botState.players.length,
    numEdges: encoded.moves.length,
    activePlayerId: botState.myPlayer,
    turnNumber: botState.turnNumber,
    shaped: false,
    deltaTerritory: 0,
    elimsByLearner: 0,
  });
  expect(parsed.edgeIndex).toEqual(encoded.edgeIndex);
  for (const key of ['nodes', 'players', 'edges']) {
    expect(parsed[key]).toEqual(encoded[key].map(row => row.map(Math.fround)));
  }
  expect(parsed.board).toEqual(encoded.board.map(Math.fround));
  expect(serializeObsFrame(parsed).equals(bytes)).toBe(true);
  expect(parseObsFrame(bytes.buffer)).toEqual(parsed);
  const offsetView = new Uint8Array(bytes.length + 3);
  offsetView.set(bytes, 3);
  expect(parseObsFrame(offsetView.subarray(3))).toEqual(parsed);
});

it('inserts only two raw reward signals after the 48-byte base header', () => {
  const signals = { shaped: true, deltaTerritory: -2.5, elimsByLearner: 3 };
  const base = serializeObsFrame(frame);
  const shaped = serializeObsFrame({ ...frame, ...signals });
  expect(shaped.byteLength).toBe(base.byteLength + 8);
  expect(shaped.subarray(0, 48).equals(base.subarray(0, 48))).toBe(true);
  expect(shaped.readFloatLE(48)).toBe(-2.5);
  expect(shaped.readInt32LE(52)).toBe(3);
  expect(shaped.subarray(56).equals(base.subarray(48))).toBe(true);
  expect(parseObsFrame(shaped, { shaped: true })).toMatchObject({ ...meta, ...signals });
  expect(() => parseObsFrame(shaped)).toThrow(/bytes ≠ expected/);
  expect(() => parseObsFrame(base, { shaped: true })).toThrow(/bytes ≠ expected/);
});

it('permits an empty action space but rejects invalid dimensions or ragged rows', () => {
  const empty = { numEdges: 0, edges: [], edgeIndex: [] };
  expect(parseObsFrame(serializeObsFrame({ ...frame, ...empty }))).toMatchObject(empty);
  for (const [overrides, reason] of [
    [{ maxAreas: 0 }, /maxAreas=0 must be a positive integer/],
    [{ numEdges: -1 }, /non-negative integer/],
    [{ nodes: frame.nodes.slice(1) }, /nodes height/],
    [{ board: [] }, /board width/],
    [{ edges: [...frame.edges.slice(0, -1), []] }, /edges width/],
    [{ edgeIndex: [...frame.edgeIndex.slice(0, -1), [0]] }, /edgeIndex width/],
  ])
    expect(() => serializeObsFrame({ ...frame, ...overrides })).toThrow(reason);
});

it('rejects invalid inputs, corrupt magic and incomplete or oversized frames', () => {
  expect(() => parseObsFrame(42)).toThrow(/must be a Buffer, Uint8Array, or ArrayBuffer/);
  expect(() => parseObsFrame(Buffer.alloc(10))).toThrow(/< 48-byte header/);
  const bytes = serializeObsFrame(frame);
  expect(() => parseObsFrame(Buffer.concat([bytes, Buffer.alloc(1)]))).toThrow(/bytes ≠ expected/);
  bytes.writeInt32LE(-1, 16);
  expect(() => parseObsFrame(bytes)).toThrow(/invalid tensor dimensions/);
  bytes.writeInt32LE(0, 0);
  expect(() => parseObsFrame(bytes)).toThrow(/bad magic/);
});
