import {
  deserializeReplay,
  replayToState,
  serializeReplay,
  SUPPORTED_REPLAY_VERSIONS,
} from '../arena/replayFormat.js';
import { DEFAULT_DICE_PER_AREA } from '../engine/constants.js';
import { MAP_SIZE_PRESETS } from '../utils/config.js';

const PREFIX = '#replay=';
// A published match normally needs 23–47 KB. Bound both decoder input and
// synchronous verification work before passing an untrusted URL to the engine.
const MAX_ENCODED = 1024 * 1024;
const MAX_ACTIONS = 10000;

export function sharedReplayLink(replay, location = window.location) {
  if (replay.actions.length > MAX_ACTIONS) return null;
  const body = serializeReplay(replay);
  if (body.length > MAX_ENCODED) return null;
  return `${location.origin}${location.pathname}${PREFIX}${body}`;
}

// Check a published JSON recording or decoded link before changing screens.
// Player names and action fields become visible in the viewer.
export function prepareReplay(recording) {
  const { version, config, actions, metadata } = recording ?? {};
  if (
    !SUPPORTED_REPLAY_VERSIONS.includes(version) ||
    !config ||
    !metadata ||
    !Array.isArray(actions)
  ) {
    throw new Error('Invalid or unsupported recording.');
  }
  const { playerCount, seed, mapWidth, mapHeight, maxAreas, dicePerArea, handicap } = config;
  const { bots, turnCount, winner, timestamp } = metadata;
  // Only accept board sizes produced by setup or the arena. The ten-seat
  // online matches can have more players than the new-game picker offers.
  const preset = Object.values(MAP_SIZE_PRESETS).find(
    size => size.mapWidth === mapWidth && size.mapHeight === mapHeight && size.maxAreas === maxAreas
  );
  if (
    !preset ||
    dicePerArea !== DEFAULT_DICE_PER_AREA ||
    !Number.isSafeInteger(seed) ||
    !Number.isInteger(playerCount) ||
    playerCount < 2 ||
    playerCount >= maxAreas ||
    actions.length > MAX_ACTIONS ||
    (version === 1 && handicap != null)
  )
    throw new Error('Invalid board');

  if (
    !Array.isArray(bots) ||
    bots.length > playerCount ||
    !bots.every(name => typeof name === 'string' && name.length <= 128) ||
    (timestamp != null && (typeof timestamp !== 'string' || timestamp.length > 128)) ||
    !Number.isSafeInteger(turnCount) ||
    turnCount < 0 ||
    (winner !== null && (!Number.isInteger(winner) || winner < 0 || winner >= playerCount))
  )
    throw new Error('Invalid players');

  const replay = {
    version,
    config: { ...preset, seed, playerCount, dicePerArea, handicap },
    metadata: { bots, turnCount, winner, timestamp },
    actions: actions.map(({ type, from, to }) => {
      if (type === 'END_TURN') return { type };
      if (type === 'ATTACK' && Number.isInteger(from) && Number.isInteger(to)) {
        return { type, from, to };
      }
      throw new Error('Invalid action');
    }),
  };
  if (metadata.competition === true) replay.metadata.competition = true;
  // Check legality, handicap and map generation once, without copying a
  // growing history for every action. Never run bots from a shared link.
  const verified = replayToState(
    { ...replay, config: { ...replay.config, recordHistory: false } },
    actions.length
  );
  if (handicap != null) replay.config.handicap = verified.config.handicap;
  // A link can carry a stale or edited winner. Arena and regular play count
  // turns differently, but both use the engine's winner for the final board.
  replay.metadata.winner = verified.winner;
  return replay;
}

/** Read a copied link on startup. Returning home should leave a clean URL. */
export function openSharedReplay(store, controller, view = window) {
  const { location, history } = view;
  const { hash, pathname, search } = location;
  if (!hash.startsWith(PREFIX)) return;

  function clearHash() {
    if (location.hash === hash) history.replaceState(history.state, '', pathname + search);
  }

  let replay;
  try {
    const body = hash.slice(PREFIX.length);
    if (body.length > MAX_ENCODED) throw new Error('Oversized link');
    replay = prepareReplay(deserializeReplay(body));
  } catch (err) {
    console.warn('[sharedReplay] Could not open replay link:', err);
    store.setState({ error: 'This replay link is invalid or incomplete.' });
    clearHash();
    return;
  }
  controller.goToReplay(replay);
  const unsubscribe = store.subscribe(({ screen }) => {
    if (screen !== 'replay') {
      unsubscribe();
      clearHash();
    }
  });
}
