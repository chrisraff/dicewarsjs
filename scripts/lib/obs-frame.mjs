// The Python trainer reads these same little-endian fields with HEADER_STRUCT
// and HEADER_STRUCT_SHAPED in ml/dicewars_ppo/constants.py. Only the trainer
// sees the optional reward tail. The tensors and ENCODING_VERSION are shared.

import {
  ENCODING_VERSION,
  NODE_FEATURES,
  PLAYER_FEATURES,
  BOARD_FEATURES,
  EDGE_FEATURES,
} from '../../src/arena/encodeObservation.js';

// Match the numeric protocol tag, including its little-endian byte order.
export const OBS_FRAME_MAGIC = 0x44574f42;

const NODE_W = NODE_FEATURES.length;
const PLAYER_W = PLAYER_FEATURES.length;
const BOARD_W = BOARD_FEATURES.length;
const EDGE_W = EDGE_FEATURES.length;

// Eleven i32 fields and a float for placement. Shaping adds one f32 and one i32.
const headerBytesFor = shaped => (shaped ? 56 : 48);

function payloadBytes(maxAreas, playerCount, numEdges) {
  // Node, player, board and legal edge features (f32), followed by the
  // from/to pairs (i32). The trailing STOP has its own edge and [0, 0] pair.
  return 4 * (maxAreas * NODE_W + playerCount * PLAYER_W + BOARD_W + numEdges * (EDGE_W + 2));
}

/** Only a turn-limit truncation lets the trainer bootstrap a value at terminal. */
export function buildObsFrame({
  encoded,
  botState,
  maxAreas,
  terminal = 0,
  winner = -1,
  won = 0,
  truncated = 0,
  placement = 0,
  shaped = false,
  deltaTerritory = 0,
  elimsByLearner = 0,
}) {
  return {
    magic: OBS_FRAME_MAGIC,
    encodingVersion: ENCODING_VERSION,
    maxAreas,
    playerCount: botState.players.length,
    numEdges: encoded.moves.length,
    activePlayerId: botState.myPlayer,
    turnNumber: botState.turnNumber,
    terminal,
    winner,
    won,
    truncated,
    placement,
    shaped,
    deltaTerritory,
    elimsByLearner,
    nodes: encoded.nodes,
    players: encoded.players,
    board: encoded.board,
    edges: encoded.edges,
    edgeIndex: encoded.edgeIndex,
  };
}

// Allocate a dedicated buffer. The server transfers its ArrayBuffer to the
// socket worker, so a pooled slice would copy unrelated bytes or fail transfer.
export function serializeObsFrame(frame) {
  const { maxAreas, playerCount, numEdges } = frame;

  assertDim('maxAreas', maxAreas);
  assertDim('playerCount', playerCount);
  assertDim('numEdges', numEdges, /* allowZero */ true);

  assertHeight('nodes', frame.nodes, maxAreas);
  assertHeight('players', frame.players, playerCount);
  assertHeight('edges', frame.edges, numEdges);
  assertHeight('edgeIndex', frame.edgeIndex, numEdges);

  const headerBytes = headerBytesFor(frame.shaped);
  const totalBytes = headerBytes + payloadBytes(maxAreas, playerCount, numEdges);
  const buf = Buffer.allocUnsafeSlow(totalBytes);
  const view = new DataView(buf.buffer);

  view.setInt32(0, frame.magic, true);
  view.setInt32(4, frame.encodingVersion, true);
  view.setInt32(8, maxAreas, true);
  view.setInt32(12, playerCount, true);
  view.setInt32(16, numEdges, true);
  view.setInt32(20, frame.activePlayerId, true);
  view.setInt32(24, frame.turnNumber, true);
  view.setInt32(28, frame.terminal, true);
  view.setInt32(32, frame.winner, true);
  view.setInt32(36, frame.won, true);
  view.setInt32(40, frame.truncated, true);
  view.setFloat32(44, frame.placement, true);
  if (frame.shaped) {
    view.setFloat32(48, frame.deltaTerritory ?? 0, true);
    view.setInt32(52, frame.elimsByLearner ?? 0, true);
  }

  let offset = headerBytes;
  function writeFloats(name, row, width) {
    if (row.length !== width) {
      throw new Error(`serializeObsFrame: ${name} width ${row.length} ≠ ${width}.`);
    }
    for (let i = 0; i < width; i++, offset += 4) view.setFloat32(offset, row[i], true);
  }

  for (let i = 0; i < maxAreas; i++) writeFloats('nodes', frame.nodes[i], NODE_W);
  for (let i = 0; i < playerCount; i++) writeFloats('players', frame.players[i], PLAYER_W);
  writeFloats('board', frame.board, BOARD_W);
  for (let i = 0; i < numEdges; i++) writeFloats('edges', frame.edges[i], EDGE_W);
  for (let i = 0; i < numEdges; i++) {
    const pair = frame.edgeIndex[i];
    if (pair.length !== 2)
      throw new Error(`serializeObsFrame: edgeIndex width ${pair.length} ≠ 2.`);
    view.setInt32(offset, pair[0], true);
    view.setInt32(offset + 4, pair[1], true);
    offset += 8;
  }
  return buf;
}

/** @param {Buffer|Uint8Array|ArrayBuffer} input */
export function parseObsFrame(input, { shaped = false } = {}) {
  let view;
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  } else if (input instanceof ArrayBuffer) {
    view = new DataView(input);
  } else {
    throw new Error('parseObsFrame: input must be a Buffer, Uint8Array, or ArrayBuffer.');
  }
  const headerBytes = headerBytesFor(shaped);
  if (view.byteLength < headerBytes) {
    throw new Error(`parseObsFrame: ${view.byteLength} bytes < ${headerBytes}-byte header.`);
  }
  const magic = view.getInt32(0, true);
  if (magic !== OBS_FRAME_MAGIC) {
    throw new Error(
      `parseObsFrame: bad magic 0x${(magic >>> 0).toString(16)} (expected ` +
        `0x${OBS_FRAME_MAGIC.toString(16)}) — not a DWOB frame or wrong endianness.`
    );
  }
  const maxAreas = view.getInt32(8, true);
  const playerCount = view.getInt32(12, true);
  const numEdges = view.getInt32(16, true);
  if (maxAreas < 1 || playerCount < 1 || numEdges < 0)
    throw new Error('parseObsFrame: invalid tensor dimensions.');
  const expectedBytes = headerBytes + payloadBytes(maxAreas, playerCount, numEdges);
  if (view.byteLength !== expectedBytes) {
    throw new Error(
      `parseObsFrame: ${view.byteLength} bytes ≠ expected ${expectedBytes} for ` +
        `maxAreas=${maxAreas} playerCount=${playerCount} numEdges=${numEdges} ` +
        `(shaped=${shaped}). A shaped/unshaped parse mismatch lands here.`
    );
  }

  let offset = headerBytes;
  function floats(width) {
    const row = new Array(width);
    for (let i = 0; i < width; i++, offset += 4) row[i] = view.getFloat32(offset, true);
    return row;
  }
  function rows(height, width) {
    const result = new Array(height);
    for (let i = 0; i < height; i++) result[i] = floats(width);
    return result;
  }

  return {
    magic,
    encodingVersion: view.getInt32(4, true),
    maxAreas,
    playerCount,
    numEdges,
    activePlayerId: view.getInt32(20, true),
    turnNumber: view.getInt32(24, true),
    terminal: view.getInt32(28, true),
    winner: view.getInt32(32, true),
    won: view.getInt32(36, true),
    truncated: view.getInt32(40, true),
    placement: view.getFloat32(44, true),
    shaped,
    deltaTerritory: shaped ? view.getFloat32(48, true) : 0,
    elimsByLearner: shaped ? view.getInt32(52, true) : 0,
    nodes: rows(maxAreas, NODE_W),
    players: rows(playerCount, PLAYER_W),
    board: floats(BOARD_W),
    edges: rows(numEdges, EDGE_W),
    edgeIndex: Array.from({ length: numEdges }, (_, i) => [
      view.getInt32(offset + i * 8, true),
      view.getInt32(offset + i * 8 + 4, true),
    ]),
  };
}

function assertDim(name, v, allowZero = false) {
  if (!Number.isInteger(v) || v < 0 || (!allowZero && v === 0)) {
    throw new Error(
      `serializeObsFrame: ${name}=${v} must be a ${allowZero ? 'non-negative' : 'positive'} integer.`
    );
  }
}

function assertHeight(name, rows, height) {
  if (rows.length !== height) {
    throw new Error(`serializeObsFrame: ${name} height ${rows.length} ≠ ${height}.`);
  }
}
