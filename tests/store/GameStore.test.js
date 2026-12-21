import {
  createGameStore,
  playerName,
  HUMAN_PLAYER_NAME,
  visibleBoard,
} from '../../src/store/GameStore.js';
import { DIFFICULTY_MODES } from '../../src/ai/difficultyModes.js';
import { DEFAULTS } from '../../src/store/PreferencesManager.js';

it('starts at the title with the Standard lineup and no leftover match state', () => {
  const state = createGameStore().getState();
  expect(state).toMatchObject({
    screen: 'title',
    attackPreview: null,
    supplyGroup: null,
    reinforcingPlayer: null,
    gameState: null,
    humanPlayerIndex: 0,
    aiSpeed: 1,
    preferences: DEFAULTS,
    error: null,
    playerNames: [],
    config: {
      playerCount: 7,
      difficulty: 'standard',
      luck: 0,
      aiAssignments: DIFFICULTY_MODES.standard.lineup,
    },
  });
  const second = createGameStore().getState();
  expect(state.config.aiAssignments).not.toBe(DIFFICULTY_MODES.standard.lineup);
  expect(state.config.aiAssignments).not.toBe(second.config.aiAssignments);
  expect(state.preferences).not.toBe(DEFAULTS);
});

it('delivers previous and next snapshots, isolates subscriber errors and honors unsubscribe', () => {
  const store = createGameStore({ screen: 'playing', aiSpeed: 3 });
  const before = store.getState();
  const failure = new Error('broken view');
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const subscriber = vi.fn().mockImplementationOnce(() => {
    throw failure;
  });
  const other = vi.fn();
  try {
    store.subscribe(subscriber);
    const remove = store.subscribe(other);
    store.setState({ selectedFrom: 1 });
    const first = store.getState();
    expect(before.selectedFrom).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.any(String), failure);
    remove();
    store.setState({ selectedTo: 5 });
    expect(other).toHaveBeenCalledExactlyOnceWith(first, before);
    expect(subscriber).toHaveBeenCalledTimes(2);
    expect(subscriber).toHaveBeenLastCalledWith(store.getState(), first);
    expect(store.getState()).toMatchObject({
      screen: 'playing',
      aiSpeed: 3,
      selectedFrom: 1,
      selectedTo: 5,
    });
  } finally {
    error.mockRestore();
  }
});

it('keeps the pre-roll board visible until the result clears', () => {
  const before = {},
    after = {};
  const store = createGameStore({ gameState: after, battleResult: { before } });
  expect(visibleBoard(store.getState())).toBe(before);
  store.setState({ battleResult: null });
  expect(visibleBoard(store.getState())).toBe(after);
});

it('labels seats by lineup with a one-based fallback', () => {
  const names = [HUMAN_PLAYER_NAME, 'Blitz'];
  expect(playerName(names, 0)).toBe('You');
  expect(playerName(names, 1)).toBe('Blitz');
  expect(playerName(names, 2)).toBe('Player 3');
  expect(playerName(undefined, 0)).toBe('Player 1');
});
