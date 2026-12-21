// @vitest-environment jsdom
import {
  createTitleAttractMode,
  ATTACK_STEP_MS,
  END_TURN_STEP_MS,
  ROUND_RESTART_MS,
} from '../../src/controller/TitleAttractMode.js';
import { createGameStore } from '../../src/store/GameStore.js';

let store, renderer, mode;

function setup(options = {}) {
  mode = createTitleAttractMode({ store, renderer, botLoader: async () => [() => 0], ...options });
}

beforeEach(() => {
  vi.useFakeTimers();
  store = createGameStore({ screen: 'arena', config: { luck: 2 } });
  renderer = { initialized: true, drawMap: vi.fn(), update: vi.fn() };
});

afterEach(() => {
  mode.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('runs real bots without a handicap, copying replay history or modifying the live game', async () => {
  setup({ botLoader: undefined });
  const live = store.getState();
  await mode.start();
  await mode.start();
  expect(renderer.drawMap).toHaveBeenCalledOnce();
  const [initial] = renderer.drawMap.mock.calls[0];
  expect(initial.config.handicap).toBeNull();
  vi.advanceTimersByTime(ATTACK_STEP_MS);
  const [before, after] = renderer.update.mock.calls[0];
  expect(before).toBe(initial);
  expect(after).not.toBe(before);
  expect(after.history).toBe(before.history);
  expect(store.getState()).toBe(live);
});

it.each([null, { initialized: false }])(
  'skips bot loading when the renderer is unavailable (%j)',
  async missing => {
    const botLoader = vi.fn();
    setup({ renderer: missing, botLoader });
    await mode.start();
    expect(mode.isRunning()).toBe(false);
    expect(botLoader).not.toHaveBeenCalled();
  }
);

it('shares one board across the hubs and leaves the title, preview and play alone', async () => {
  store.setState({ screen: 'title' });
  const botLoader = vi.fn(async () => [() => 0]);
  setup({ botLoader });
  mode.attach();
  mode.attach();
  store.setState({ screen: 'mapPreview' });
  store.setState({ screen: 'title' });
  expect(botLoader).not.toHaveBeenCalled();

  store.setState({ screen: 'arena' });
  await vi.advanceTimersByTimeAsync(0);
  store.setState({ screen: 'tournament' });
  store.setState({ screen: 'onlineLeaderboard' });
  store.setState({ rulesOpen: true });
  vi.advanceTimersByTime(ATTACK_STEP_MS);
  expect(renderer.drawMap).toHaveBeenCalledOnce();
  expect(renderer.update).toHaveBeenCalledOnce();

  store.setState({ screen: 'title' });
  expect(mode.isRunning()).toBe(false);
  vi.advanceTimersByTime(ROUND_RESTART_MS);
  store.setState({ screen: 'arena' });
  await vi.advanceTimersByTimeAsync(0);
  expect(botLoader).toHaveBeenCalledOnce();
  expect(renderer.drawMap).toHaveBeenCalledTimes(2);
  expect(renderer.drawMap.mock.calls[1][0]).not.toBe(renderer.drawMap.mock.calls[0][0]);
  store.setState({ screen: 'playing' });
  vi.advanceTimersByTime(ROUND_RESTART_MS);
  expect(mode.isRunning()).toBe(false);
  expect(renderer.update).toHaveBeenCalledOnce();
});

it('does not paint over a live game when bots load after leaving a hub', async () => {
  setup();
  mode.attach();
  store.setState({ screen: 'playing' });
  await vi.advanceTimersByTimeAsync(ATTACK_STEP_MS);
  expect(renderer.drawMap).not.toHaveBeenCalled();
  expect(renderer.update).not.toHaveBeenCalled();
});

it.each(['resolve', 'reject'])(
  'ignores an old bot load (%s) after returning to a hub',
  async outcome => {
    const stale = Promise.withResolvers();
    const bot = vi.fn(() => 0);
    const botLoader = vi.fn().mockReturnValueOnce(stale.promise).mockResolvedValueOnce([bot]);
    setup({ botLoader });
    mode.attach();
    store.setState({ screen: 'title' });
    store.setState({ screen: 'tournament' });
    await vi.advanceTimersByTimeAsync(0);
    if (outcome === 'resolve') stale.resolve([() => 0]);
    else stale.reject(new Error('old request'));
    await vi.advanceTimersByTimeAsync(ATTACK_STEP_MS);
    expect(mode.isRunning()).toBe(true);
    expect(renderer.drawMap).toHaveBeenCalledOnce();
    expect(bot).toHaveBeenCalledOnce();
    expect(renderer.update).toHaveBeenCalledOnce();
  }
);

it.each(['load', 'draw'])(
  'stops after a failed %s and retries on the next hub visit',
  async failure => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const botLoader = vi.fn(async () => [() => 0]);
    const cause = new Error(failure);
    if (failure === 'load') botLoader.mockRejectedValueOnce(cause);
    else
      renderer.drawMap.mockImplementationOnce(() => {
        throw cause;
      });
    setup({ botLoader });
    mode.attach();
    await vi.advanceTimersByTimeAsync(ATTACK_STEP_MS);
    expect(error).toHaveBeenCalledExactlyOnceWith(expect.any(String), cause);
    expect(mode.isRunning()).toBe(false);
    expect(renderer.update).not.toHaveBeenCalled();

    store.setState({ screen: 'title' });
    store.setState({ screen: 'arena' });
    await vi.advanceTimersByTimeAsync(ATTACK_STEP_MS);
    expect(renderer.update).toHaveBeenCalledOnce();
  }
);

it('pauses for reduced motion or a hidden tab, including during bot loading', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const pending = Promise.withResolvers();
  const unsubscribe = vi.fn();
  const preferences = {
    effectiveReducedMotion: vi.fn(() => false),
    subscribe: vi.fn(() => unsubscribe),
  };
  setup({ botLoader: () => pending.promise, preferencesManager: preferences });
  mode.attach();
  const [notify] = preferences.subscribe.mock.calls[0];
  notify();
  vi.advanceTimersByTime(ATTACK_STEP_MS);
  expect(renderer.drawMap).not.toHaveBeenCalled();

  pending.resolve([() => 0]);
  await vi.advanceTimersByTimeAsync(ATTACK_STEP_MS);
  expect(renderer.drawMap).toHaveBeenCalledOnce();
  expect(renderer.update).not.toHaveBeenCalled();

  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(ATTACK_STEP_MS);
  expect(renderer.update).toHaveBeenCalledOnce();
  preferences.effectiveReducedMotion.mockReturnValue(true);
  notify();
  vi.advanceTimersByTime(ATTACK_STEP_MS);
  expect(renderer.update).toHaveBeenCalledOnce();

  preferences.effectiveReducedMotion.mockReturnValue(false);
  notify();
  vi.advanceTimersByTime(ATTACK_STEP_MS);
  expect(renderer.update).toHaveBeenCalledTimes(2);
  store.setState({ screen: 'title' });
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(ATTACK_STEP_MS);
  expect(renderer.update).toHaveBeenCalledTimes(2);
  mode.destroy();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it.each(['pass', 'invalid', 'throw'])(
  'ends the turn on a bot %s and uses the shorter delay',
  async action => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = game => {
      if (action === 'throw') throw new TypeError('bad bot');
      if (action === 'pass') return 0;
      game.area_from = game.area_to = 1;
      return 1;
    };
    setup({ botLoader: async () => [bot] });
    await mode.start();
    vi.advanceTimersByTime(ATTACK_STEP_MS + END_TURN_STEP_MS - 1);
    expect(renderer.update).toHaveBeenCalledOnce();
    const [before, after] = renderer.update.mock.calls[0];
    expect(after.currentPlayerIndex).not.toBe(before.currentPlayerIndex);
    vi.advanceTimersByTime(1);
    expect(renderer.update).toHaveBeenCalledTimes(2);
    if (action === 'throw') expect(error).toHaveBeenCalled();
  }
);

it.each(['limit', 'render error'])(
  'lingers after a round ends by %s before drawing a fresh board',
  async reason => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    if (reason === 'render error')
      renderer.update.mockImplementationOnce(() => {
        throw new Error('render');
      });
    setup({ maxActionsPerRound: reason === 'limit' ? 1 : 10 });
    await mode.start();
    vi.advanceTimersByTime(ATTACK_STEP_MS + ROUND_RESTART_MS - 1);
    expect(renderer.update).toHaveBeenCalledOnce();
    expect(renderer.drawMap).toHaveBeenCalledOnce();
    if (reason === 'render error') expect(error).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(renderer.drawMap).toHaveBeenCalledTimes(2);
    expect(renderer.drawMap.mock.calls[1][0]).not.toBe(renderer.drawMap.mock.calls[0][0]);
  }
);
