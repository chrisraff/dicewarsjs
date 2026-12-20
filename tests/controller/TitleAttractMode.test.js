// @vitest-environment jsdom
/**
 * TitleAttractMode tests
 *
 * The background AI game behind the bot-hub screens: it must draw
 * and advance a private engine game on a timer, honor reduced motion, survive
 * a missing renderer, and start/stop strictly with the attract screens.
 */

import {
  createTitleAttractMode,
  ATTACK_STEP_MS,
  END_TURN_STEP_MS,
  ROUND_RESTART_MS,
} from '../../src/controller/TitleAttractMode.js';
import { createGameStore } from '../../src/store/GameStore.js';

/** Longest single-tick delay — advancing by this always fires a pending tick. */
const MAX_STEP_MS = Math.max(ATTACK_STEP_MS, END_TURN_STEP_MS);

function makeHubStore() {
  return createGameStore({ screen: 'arena' });
}

function makeRenderer() {
  return {
    initialized: true,
    drawMap: vi.fn(),
    update: vi.fn(),
  };
}

function makePrefs({ reduced = false } = {}) {
  return {
    effectiveReducedMotion: vi.fn(() => reduced),
    subscribe: vi.fn(() => () => {}),
  };
}

/** Sum of board-draw + step calls, to detect any renderer activity. */
const renderCalls = renderer =>
  renderer.drawMap.mock.calls.length + renderer.update.mock.calls.length;

describe('TitleAttractMode', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('start() generates a game and draws it', async () => {
    const renderer = makeRenderer();
    const mode = createTitleAttractMode({ store: makeHubStore(), renderer });

    await mode.start();

    expect(mode.isRunning()).toBe(true);
    expect(renderer.drawMap).toHaveBeenCalledTimes(1);
    const state = renderer.drawMap.mock.calls[0][0];
    expect(state.areas.length).toBeGreaterThan(1);
    expect(state.phase).toBe('playing');
    mode.destroy();
  });

  it('never handicaps the decorative board (#179)', async () => {
    // The attract game is bot-vs-bot with no human seat, so it must be created
    // exactly like a competitive one: handicap off. A luck rung sitting in the
    // store (the player's title-screen choice) must not leak onto it.
    const renderer = makeRenderer();
    const store = createGameStore({ screen: 'arena', config: { luck: 2 } });
    const mode = createTitleAttractMode({ store, renderer });

    await mode.start();

    expect(renderer.drawMap.mock.calls[0][0].config.handicap).toBeNull();
    mode.destroy();
  });

  it('advances the background game on each timer step', async () => {
    const renderer = makeRenderer();
    const mode = createTitleAttractMode({ store: makeHubStore(), renderer });
    await mode.start();

    vi.advanceTimersByTime(MAX_STEP_MS);
    expect(renderer.update).toHaveBeenCalledTimes(1);
    // update(prev, next) receives two distinct engine states
    const [prev, next] = renderer.update.mock.calls[0];
    expect(prev).not.toBe(next);

    // A bot that passed has a shorter delay before the next step.
    await vi.advanceTimersToNextTimerAsync();
    expect(renderer.update).toHaveBeenCalledTimes(2);
    mode.destroy();
  });

  it('stop() halts stepping', async () => {
    const renderer = makeRenderer();
    const mode = createTitleAttractMode({ store: makeHubStore(), renderer });
    await mode.start();
    vi.advanceTimersByTime(MAX_STEP_MS);
    const before = renderCalls(renderer);

    mode.stop();
    vi.advanceTimersByTime(MAX_STEP_MS * 20);

    expect(mode.isRunning()).toBe(false);
    expect(renderCalls(renderer)).toBe(before);
    mode.destroy();
  });

  it('lingers on a finished round, then generates a fresh board', async () => {
    const renderer = makeRenderer();
    // Cap the round at a single action so the restart path triggers quickly.
    const mode = createTitleAttractMode({
      store: makeHubStore(),
      renderer,
      maxActionsPerRound: 1,
    });
    await mode.start();
    expect(renderer.drawMap).toHaveBeenCalledTimes(1);

    // One step reaches the cap → the board lingers (no new drawMap yet)…
    vi.advanceTimersByTime(MAX_STEP_MS);
    expect(renderer.drawMap).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(ROUND_RESTART_MS - 1);
    expect(renderer.drawMap).toHaveBeenCalledTimes(1);

    // …then a fresh map is generated and drawn.
    vi.advanceTimersByTime(1);
    expect(renderer.drawMap).toHaveBeenCalledTimes(2);
    expect(renderer.drawMap.mock.calls[1][0]).not.toBe(renderer.drawMap.mock.calls[0][0]);
    mode.destroy();
  });

  it('draws a static board without stepping under reduced motion', async () => {
    const renderer = makeRenderer();
    const mode = createTitleAttractMode({
      store: makeHubStore(),
      renderer,
      preferencesManager: makePrefs({ reduced: true }),
    });
    await mode.start();

    expect(renderer.drawMap).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MAX_STEP_MS * 20);
    expect(renderer.update).not.toHaveBeenCalled();
    mode.destroy();
  });

  it('no-ops without a renderer or with an uninitialized one', async () => {
    const store = makeHubStore();
    const noRenderer = createTitleAttractMode({ store, renderer: null });
    await noRenderer.start();
    expect(noRenderer.isRunning()).toBe(false);

    const uninit = createTitleAttractMode({ store, renderer: { initialized: false } });
    await uninit.start();
    expect(uninit.isRunning()).toBe(false);
    noRenderer.destroy();
    uninit.destroy();
  });

  it('never loads bots or draws a board on the title, including after map preview (#180)', async () => {
    const renderer = makeRenderer();
    const store = createGameStore();
    const botLoader = vi.fn(async () => [() => 0]);
    const mode = createTitleAttractMode({ store, renderer, botLoader });

    mode.attach();
    await mode.start();
    store.setState({ screen: 'mapPreview' });
    store.setState({ screen: 'title' });
    await vi.advanceTimersByTimeAsync(MAX_STEP_MS * 5);

    expect(mode.isRunning()).toBe(false);
    expect(botLoader).not.toHaveBeenCalled();
    expect(renderCalls(renderer)).toBe(0);
    mode.destroy();
  });

  it('shares one board across hubs, stops on the title and leaves play to the controller', async () => {
    const renderer = makeRenderer();
    const store = createGameStore();
    const mode = createTitleAttractMode({ store, renderer });

    mode.attach();
    store.setState({ screen: 'arena' });
    await vi.waitFor(() => expect(renderer.drawMap).toHaveBeenCalledTimes(1));
    for (const screen of ['tournament', 'onlineLeaderboard']) {
      store.setState({ screen });
      expect(mode.isRunning()).toBe(true);
    }
    vi.advanceTimersByTime(MAX_STEP_MS);
    expect(renderer.update).toHaveBeenCalledTimes(1);
    expect(renderer.drawMap).toHaveBeenCalledTimes(1);

    store.setState({ screen: 'title' });
    expect(mode.isRunning()).toBe(false);
    vi.advanceTimersByTime(MAX_STEP_MS * 5);
    expect(renderCalls(renderer)).toBe(2);

    store.setState({ screen: 'onlineLeaderboard' });
    await vi.waitFor(() => expect(renderer.drawMap).toHaveBeenCalledTimes(2));
    expect(renderer.drawMap.mock.calls[1][0]).not.toBe(renderer.drawMap.mock.calls[0][0]);

    store.setState({ screen: 'playing' });
    expect(mode.isRunning()).toBe(false);
    vi.advanceTimersByTime(MAX_STEP_MS * 5);
    expect(renderCalls(renderer)).toBe(3);
    mode.destroy();
  });

  it.each(['title', 'playing'])(
    'ignores bots that finish loading after leaving for %s',
    async screen => {
      const renderer = makeRenderer();
      const store = makeHubStore();
      const mode = createTitleAttractMode({ store, renderer, botLoader: async () => [() => 0] });

      mode.attach();
      store.setState({ screen });
      await vi.advanceTimersByTimeAsync(MAX_STEP_MS * 5);

      expect(mode.isRunning()).toBe(false);
      expect(renderCalls(renderer)).toBe(0);
      mode.destroy();
    }
  );

  it.each(['success', 'failure'])(
    'ignores a late bot load %s after returning through the title',
    async outcome => {
      const renderer = makeRenderer();
      const store = makeHubStore();
      const activeBot = vi.fn(() => 0);
      const botLoader = vi
        .fn()
        .mockImplementationOnce(async () => {
          // The second visit starts its game before the first load settles.
          await new Promise(resolve => setTimeout(resolve, 1));
          if (outcome === 'failure') throw new Error('old request');
          return [() => 0];
        })
        .mockResolvedValueOnce([activeBot]);
      const mode = createTitleAttractMode({ store, renderer, botLoader });

      mode.attach();
      store.setState({ screen: 'title' });
      store.setState({ screen: 'tournament' });
      await vi.advanceTimersByTimeAsync(MAX_STEP_MS);

      expect(mode.isRunning()).toBe(true);
      expect(renderer.drawMap).toHaveBeenCalledTimes(1);
      expect(activeBot).toHaveBeenCalledTimes(1);
      expect(renderer.update).toHaveBeenCalledTimes(1);
      mode.destroy();
    }
  );

  it('retries a failed load on the next hub visit', async () => {
    const renderer = makeRenderer();
    const store = makeHubStore();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const botLoader = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([() => 0]);
    const mode = createTitleAttractMode({ store, renderer, botLoader });

    mode.attach();
    await vi.advanceTimersByTimeAsync(0);
    expect(mode.isRunning()).toBe(false);
    expect(renderCalls(renderer)).toBe(0);
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();

    store.setState({ screen: 'title' });
    store.setState({ screen: 'arena' });
    await vi.advanceTimersByTimeAsync(MAX_STEP_MS);
    expect(renderer.drawMap).toHaveBeenCalledTimes(1);
    expect(renderer.update).toHaveBeenCalledTimes(1);
    mode.destroy();
  });

  it('waits for the foreground to step if the tab was hidden during loading', async () => {
    const renderer = makeRenderer();
    const store = makeHubStore();
    const mode = createTitleAttractMode({ store, renderer, botLoader: async () => [() => 0] });
    mode.attach();

    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(MAX_STEP_MS * 3);
      expect(renderer.update).not.toHaveBeenCalled();
    } finally {
      delete document.hidden;
    }
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(MAX_STEP_MS);
    expect(renderer.update).toHaveBeenCalledTimes(1);

    store.setState({ screen: 'title' });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(MAX_STEP_MS * 3);
    expect(renderer.update).toHaveBeenCalledTimes(1);
    mode.destroy();
  });

  it('start() while already running is a no-op (no duplicate boards)', async () => {
    const renderer = makeRenderer();
    const mode = createTitleAttractMode({ store: makeHubStore(), renderer });
    await mode.start();
    await mode.start();
    expect(renderer.drawMap).toHaveBeenCalledTimes(1);
    mode.destroy();
  });

  it('ends the turn (and keeps stepping) when a bot yields no move', async () => {
    const renderer = makeRenderer();
    // A legacy-style bot that returns 0 = "end turn"; injected via the loader.
    const mode = createTitleAttractMode({
      store: makeHubStore(),
      renderer,
      botLoader: async () => [() => 0],
    });
    await mode.start();

    expect(() => vi.advanceTimersByTime(MAX_STEP_MS)).not.toThrow();
    // The no-move fell through to END_TURN and still advanced+rendered a new state.
    expect(renderer.update).toHaveBeenCalledTimes(1);
    const [prev, next] = renderer.update.mock.calls[0];
    expect(prev).not.toBe(next);
    expect(mode.isRunning()).toBe(true);
    mode.destroy();
  });

  it('survives a bot that throws (degrades to end turn, loop stays healthy)', async () => {
    const renderer = makeRenderer();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mode = createTitleAttractMode({
      store: makeHubStore(),
      renderer,
      botLoader: async () => [
        () => {
          throw new TypeError('boom');
        },
      ],
    });
    await mode.start();

    expect(() => vi.advanceTimersByTime(MAX_STEP_MS)).not.toThrow();
    expect(renderer.update).toHaveBeenCalledTimes(1); // END_TURN fallthrough still renders
    expect(mode.isRunning()).toBe(true);
    errSpy.mockRestore();
    mode.destroy();
  });

  it('regenerates the board when a render update throws (no dead-but-running freeze)', async () => {
    const renderer = makeRenderer();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Throw on the first update only, then recover.
    renderer.update.mockImplementationOnce(() => {
      throw new Error('render boom');
    });
    const mode = createTitleAttractMode({ store: makeHubStore(), renderer });
    await mode.start();
    expect(renderer.drawMap).toHaveBeenCalledTimes(1);

    // The failing update drops the board and schedules a restart (no crash)…
    expect(() => vi.advanceTimersByTime(MAX_STEP_MS)).not.toThrow();
    expect(renderer.drawMap).toHaveBeenCalledTimes(1); // …board lingers…
    vi.advanceTimersByTime(ROUND_RESTART_MS);
    expect(renderer.drawMap).toHaveBeenCalledTimes(2); // …then a fresh board is drawn
    expect(mode.isRunning()).toBe(true);
    errSpy.mockRestore();
    mode.destroy();
  });

  it('drops ticks fired before the bot cast finishes loading (no null deref)', async () => {
    const renderer = makeRenderer();
    const prefs = makePrefs();
    // Capture the prefs subscriber so we can trigger an external schedule().
    let prefsCb;
    prefs.subscribe = vi.fn(cb => {
      prefsCb = cb;
      return () => {};
    });
    const mode = createTitleAttractMode({
      store: makeHubStore(),
      renderer,
      preferencesManager: prefs,
      botLoader: () => new Promise(() => {}), // never resolves: stay in the load window
    });

    mode.attach(); // `running` flips true synchronously; loadBots() is still pending
    expect(mode.isRunning()).toBe(true);

    // An external event schedules ticks while `botFns` is still null.
    prefsCb();
    expect(() => vi.advanceTimersByTime(MAX_STEP_MS * 3)).not.toThrow();
    expect(renderer.update).not.toHaveBeenCalled();
    expect(renderer.drawMap).not.toHaveBeenCalled();

    mode.destroy();
  });
});
