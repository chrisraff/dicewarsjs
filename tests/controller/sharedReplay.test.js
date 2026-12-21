import { createGameStore } from '../../src/store/GameStore.js';
import { createGameController } from '../../src/controller/GameController.js';
import {
  openSharedReplay,
  prepareReplay,
  sharedReplayLink,
} from '../../src/controller/sharedReplay.js';
import { createGame } from '../../src/engine/GameRunner.js';
import { createReplayFromState, serializeReplay } from '../../src/arena/replayFormat.js';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';
import leaderboard from '../fixtures/replays/leaderboard-replay-v1.json';

function boot(hash) {
  const store = createGameStore();
  const controller = createGameController(store);
  const location = new URL('https://example.test/dicewarsjs/?source=test');
  location.hash = hash;
  const history = { state: { id: 1 }, replaceState: vi.fn() };
  openSharedReplay(store, controller, { location, history });
  return { store, controller, history, location };
}

const link = replay => `#replay=${serializeReplay(replay)}`;
// A rejected link is logged for bug reports. Keep that out of the test output.
const quietWarnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

describe('shared replay links', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens a 10-player v1 recording, then removes only its fragment on Back', () => {
    const { store, controller, history } = boot(link(leaderboard));
    expect(store.getState().screen).toBe('replay');
    expect(store.getState().currentReplay).toEqual(leaderboard);
    store.setState({ settingsOpen: true });
    expect(history.replaceState).not.toHaveBeenCalled();
    controller.goBackFromReplay();
    expect(store.getState().screen).toBe('title');
    expect(history.replaceState).toHaveBeenCalledWith({ id: 1 }, '', '/dicewarsjs/?source=test');
    controller.goToArena();
    expect(history.replaceState).toHaveBeenCalledTimes(1);
  });

  it.each(Object.keys(MAP_SIZE_PRESETS))(
    'round-trips %s game links, luck and player names',
    size => {
      const game = createGame({
        ...MAP_SIZE_PRESETS[size],
        playerCount: 2,
        seed: 1820,
        handicap: { playerId: 0, level: 2 },
      });
      const replay = createReplayFromState(game, { bots: ['You', 'Δ ♛'] });
      const url = sharedReplayLink(replay, new URL('https://example.test/dicewarsjs/?query=local'));
      expect(url.startsWith('https://example.test/dicewarsjs/#replay=')).toBe(true);
      const { store, controller, location, history } = boot(new URL(url).hash);
      expect(store.getState().currentReplay).toEqual(replay);
      location.hash = '#unrelated';
      controller.goBackFromReplay();
      expect(history.replaceState).not.toHaveBeenCalled();
    }
  );

  it.each(['', '#settings'])('leaves an unrelated URL %s alone', hash => {
    const { store, history } = boot(hash);
    expect(store.getState()).toMatchObject({ screen: 'title', currentReplay: null, error: null });
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  const withConfig = changes => ({ config: { ...leaderboard.config, ...changes } });
  const withMetadata = changes => ({ metadata: { ...leaderboard.metadata, ...changes } });
  // The expected message names the check that must reject the row, so deleting
  // that check fails the test even when a later one would still reject it.
  it.each([
    ['unknown version', { version: 120 }, /Invalid or unsupported/],
    ['missing config', { config: undefined }, /Invalid or unsupported/],
    ['missing metadata', { metadata: undefined }, /Invalid or unsupported/],
    ['non-array actions', { actions: {} }, /Invalid or unsupported/],
    ['excessive dimensions', withConfig({ mapHeight: 500000 }), /Invalid board/],
    ['bad seat count', withConfig({ playerCount: -1 }), /Invalid board/],
    ['fractional seat count', withConfig({ playerCount: 2.5 }), /Invalid board/],
    ['a seat for every territory', withConfig({ playerCount: 32 }), /Invalid board/],
    ['missing seed', withConfig({ seed: null }), /Invalid board/],
    ['excessive dice', withConfig({ dicePerArea: 999999 }), /Invalid board/],
    [
      'a v1 handicap',
      { version: 1, ...withConfig({ handicap: { playerId: 0, level: 1 } }) },
      /Invalid board/,
    ],
    ['non-array names', withMetadata({ bots: 'x' }), /Invalid players/],
    [
      'more names than seats',
      withMetadata({ bots: [...leaderboard.metadata.bots, 'Extra'] }),
      /Invalid players/,
    ],
    ['wrong name type', withMetadata({ bots: [{}] }), /Invalid players/],
    ['overlong name', withMetadata({ bots: ['x'.repeat(129)] }), /Invalid players/],
    ['invalid date', withMetadata({ timestamp: {} }), /Invalid players/],
    ['overlong date', withMetadata({ timestamp: 'x'.repeat(129) }), /Invalid players/],
    ['negative turn count', withMetadata({ turnCount: -1 }), /Invalid players/],
    ['fractional turn count', withMetadata({ turnCount: 1.5 }), /Invalid players/],
    ['invalid winner', withMetadata({ winner: 100 }), /Invalid players/],
    ['unsupported action', { actions: [{ type: 'OTHER' }] }, /Invalid action/],
    ['string territory', { actions: [{ type: 'ATTACK', from: '1', to: 2 }] }, /Invalid action/],
    ['impossible attack', { actions: [{ type: 'ATTACK', from: 999, to: 1 }] }, /Replay failed/],
    [
      'illegal handicap',
      { version: 2, ...withConfig({ handicap: { playerId: -1, level: 5 } }) },
      /Replay failed/,
    ],
  ])('rejects %s without leaving setup', (_, changes, reason) => {
    quietWarnings();
    const recording = { ...leaderboard, ...changes };
    // Published recordings skip the link decoder, so prepareReplay checks them alone.
    expect(() => prepareReplay(recording)).toThrow(reason);
    const { store, history } = boot(link(recording));
    expect(store.getState()).toMatchObject({
      screen: 'title',
      currentReplay: null,
      error: expect.stringContaining('invalid'),
    });
    expect(history.replaceState).toHaveBeenCalledOnce();
  });

  it('retains the competition display hint for shared bot matches', () => {
    const metadata = { ...leaderboard.metadata, competition: true };
    const { store } = boot(link({ ...leaderboard, metadata }));
    expect(store.getState().currentReplay.metadata).toEqual(metadata);
  });

  it('derives the winner from the final board, preserving the arena turn count', () => {
    const { store } = boot(
      link({
        ...leaderboard,
        metadata: { ...leaderboard.metadata, winner: (leaderboard.metadata.winner + 1) % 10 },
      })
    );
    expect(store.getState().currentReplay.metadata).toEqual(leaderboard.metadata);
  });

  it('drops unrelated fields from a copied handicap', () => {
    const replay = {
      ...leaderboard,
      version: 2,
      config: { ...leaderboard.config, handicap: { playerId: 1, level: 1, extra: 'ignored' } },
      actions: [],
    };
    const { store } = boot(link(replay));
    expect(store.getState().currentReplay.config.handicap).toEqual({ playerId: 1, level: 1 });
  });

  it('rejects empty recordings before trying to simulate actions', () => {
    expect(() => prepareReplay(null)).toThrow('Invalid or unsupported recording.');
  });

  it('logs why a link failed, then reports it in setup and clears the fragment', () => {
    const warn = quietWarnings();
    const { store, history } = boot(
      link({ ...leaderboard, actions: [{ type: 'ATTACK', from: 999, to: 1 }] })
    );
    // A replay that no longer reproduces must be distinguishable from a truncated paste.
    expect(warn).toHaveBeenCalledWith(
      '[sharedReplay] Could not open replay link:',
      expect.objectContaining({ message: expect.stringContaining('Replay failed at action') })
    );
    expect(store.getState()).toMatchObject({
      screen: 'title',
      error: 'This replay link is invalid or incomplete.',
    });
    expect(history.replaceState).toHaveBeenCalledWith({ id: 1 }, '', '/dicewarsjs/?source=test');
  });

  it('bounds both encoded input length and replay work', () => {
    quietWarnings();
    for (const replay of [
      { ...leaderboard, actions: Array(10001).fill({ type: 'END_TURN' }) },
      { ...leaderboard, metadata: { bots: ['x'.repeat(1024 * 1024)] } },
    ]) {
      expect(sharedReplayLink(replay, new URL('https://example.test/'))).toBeNull();
      expect(boot(link(replay)).store.getState().error).toContain('invalid');
    }
  });

  it('reports a truncated share URL in setup', () => {
    quietWarnings();
    expect(boot('#replay=???').store.getState().error).toContain('incomplete');
  });
});
