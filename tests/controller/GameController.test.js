// @vitest-environment jsdom
/**
 * GameController tests
 *
 * Tests the game loop orchestration: start/accept/reject game, human click
 * handling, AI turn execution, and error recovery.
 */

import { createGameController, MAX_GAME_TURNS } from '../../src/controller/GameController.js';
import { createGameStore } from '../../src/store/GameStore.js';

/*
 * ---------------------------------------------------------------------------
 * Mocks
 * ---------------------------------------------------------------------------
 */

// Minimal game state factory
function makeGameState(overrides = {}) {
  return {
    phase: 'playing',
    grid: { width: 28, height: 32, cellCount: 896 },
    turnOrder: [0, 1],
    currentPlayerIndex: 0,
    history: [],
    areas: [
      { size: 0, owner: -1, dice: 0, neighborAreaIds: [] },
      { size: 1, owner: 0, dice: 3, neighborAreaIds: [2, 3] },
      { size: 1, owner: 1, dice: 2, neighborAreaIds: [1, 3] },
      { size: 1, owner: 0, dice: 1, neighborAreaIds: [1, 2] },
    ],
    players: [
      { id: 0, alive: true, territoryCount: 2 },
      { id: 1, alive: true, territoryCount: 1 },
    ],
    ...overrides,
  };
}

// Mock engine
vi.mock('../../src/engine/index.js', () => ({
  createGame: vi.fn(() => makeGameState()),
  applyAction: vi.fn((state, action) => {
    if (action.type === 'END_TURN') {
      return {
        ...state,
        currentPlayerIndex: (state.currentPlayerIndex + 1) % state.turnOrder.length,
        history: [...state.history, { type: 'END_TURN' }],
      };
    }
    if (action.type === 'ATTACK') {
      return {
        ...state,
        /*
         * A won attack hands the target to the attacker, which is the one thing
         * about this mock the seat tests below cannot do without: the seats the
         * controller records have to come from the board the attack was ROLLED
         * on, and a mock that left the owners alone would let a read of the
         * post-attack board pass too. Every attack here succeeds, so the flip is
         * unconditional.
         */
        areas: Object.assign([], state.areas, {
          [action.to]: { ...state.areas[action.to], owner: state.areas[action.from].owner },
        }),
        history: [
          ...state.history,
          {
            type: 'ATTACK',
            from: action.from,
            to: action.to,
            result: {
              success: true,
              attackerRoll: { values: [6], total: 6 },
              defenderRoll: { values: [1], total: 1 },
            },
          },
        ],
      };
    }
    return state;
  }),
  /*
   * The default agrees with the fixture above: area 1 (3 dice) can attack its
   * enemy neighbour 2, and nothing else can — area 3 has a single die and area
   * 2 belongs to the opponent. It has to agree, because since #204 the click
   * handler asks this list whether a territory can attack at all; a default of
   * `[]` would reject every source the fixture offers, which is the drift the
   * issue is about in miniature.
   */
  getValidMoves: vi.fn(() => [{ from: 1, to: 2, attackerDice: 3, defenderDice: 2 }]),
  ACTION_TYPES: { ATTACK: 'ATTACK', END_TURN: 'END_TURN' },
  GAME_PHASES: { PLAYING: 'playing', GAME_OVER: 'gameOver' },
}));

vi.mock('../../src/engine/AIAdapter.js', () => ({
  runAI: vi.fn(() => null), // AI immediately ends turn
}));

vi.mock('../../src/ai/aiConfig.js', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    getAIImplementation: vi.fn(async id => {
      if (id === 'FAIL_ALL') throw new Error('Module load failed');
      return vi.fn(() => 0); // AI function that ends turn
    }),
  };
});

vi.mock('../../src/arena/communityBots.js', () => ({
  getCommunityBotList: vi.fn(() => []),
  loadCommunityBot: vi.fn(() => vi.fn(() => null)), // compiled modern bot stub
}));

vi.mock('../../src/arena/modernBotAdapter.js', () => ({
  // Mirror the real adapter's shape: tag __modernBot and set the function name.
  adaptModernBot: vi.fn((fn, name) => {
    const wrapped = () => fn();
    wrapped.__modernBot = true;
    Object.defineProperty(wrapped, 'name', { value: name });
    return wrapped;
  }),
}));

vi.mock('../../src/utils/config.js', async importOriginal => ({
  /*
   * Only resolveMapSize is stubbed. The luck ladder (LUCK_LEVELS / DEFAULT_LUCK
   * / luckToHandicap) stays real: it is the mapping under test here — a stub
   * would let the controller pass the engine a shape the real one never emits.
   */
  ...(await importOriginal()),
  // Mirror the real preset table so assertions on dimensions are meaningful.
  resolveMapSize: vi.fn(size => {
    const presets = {
      small: { mapWidth: 20, mapHeight: 24, maxAreas: 20 },
      medium: { mapWidth: 28, mapHeight: 32, maxAreas: 32 },
      large: { mapWidth: 36, mapHeight: 40, maxAreas: 48 },
    };
    return presets[size] ?? presets.medium;
  }),
}));

/*
 * ---------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------
 */

/**
 * Two overlay layers as one-field models: `candidatesUp` is whether anything is
 * currently outlined on the board, `focusUp` whether the keyboard focus ring is
 * painted.
 *
 * Bare vi.fn()s can't see the failures that actually matter here. The
 * controller hand-orders its clear and `refreshCandidateHighlights()` at five
 * separate seams, and the clear takes the hints down with the selection — so
 * swapping the two at any of them leaves the live board blank while every "was
 * it called" assertion still passes. And since #211 item 3 the mid-game seams
 * must clear the selection WITHOUT touching the focus ring, which only a model
 * that distinguishes the two layers can catch. It models the real renderer's
 * outcomes, not its shape: `clearHighlights` wipes both layers (the real one by
 * delegating to clearSelectionHighlights, this one by setting both flags), and
 * `clearSelectionHighlights` leaves focus alone.
 */
function createMockHexGrid() {
  const hexGrid = {
    candidatesUp: false,
    focusUp: false,
    clearHighlights: vi.fn(() => {
      hexGrid.candidatesUp = false; // the real one wipes the hint layer too
      hexGrid.focusUp = false; // ...and the keyboard focus ring
    }),
    clearSelectionHighlights: vi.fn(() => {
      hexGrid.candidatesUp = false; // hints go with the selection
      // focusUp deliberately untouched — the ring is the keyboard's cursor
    }),
    setHighlight: vi.fn(),
    setFocusHighlight: vi.fn(() => {
      hexGrid.focusUp = true;
    }),
    clearFocusHighlight: vi.fn(() => {
      hexGrid.focusUp = false;
    }),
    setCandidateHighlights: vi.fn(() => {
      hexGrid.candidatesUp = true;
    }),
    clearCandidateHighlights: vi.fn(() => {
      hexGrid.candidatesUp = false;
    }),
    _getPlayerColor: vi.fn(() => 0xffffff),
  };
  return hexGrid;
}

function createMockRenderer() {
  return {
    initialized: true,
    drawMap: vi.fn(),
    update: vi.fn(),
    hitTest: vi.fn(() => 0),
    screenToMap: vi.fn(() => ({ x: 0, y: 0 })),
    hexGrid: createMockHexGrid(),
    getPlayerColor: vi.fn(() => 0xffffff),
    battle: {
      play: vi.fn(async () => {}),
      cancel: vi.fn(),
      destroy: vi.fn(),
    },
    dice: { destroy: vi.fn() },
    destroy: vi.fn(),
    playParticleEffect: vi.fn(),
    screenShake: vi.fn(() => Promise.resolve()),
    animateReinforcements: vi.fn(() => Promise.resolve()),
    playCelebration: vi.fn(() => Promise.resolve()),
  };
}

/** Flush all pending microtasks (Promise callbacks). */
function flushPromises() {
  return vi.advanceTimersByTimeAsync(0);
}

function createMockSoundManager() {
  return {
    play: vi.fn(),
    loadAll: vi.fn(async () => {}),
  };
}

/*
 * ---------------------------------------------------------------------------
 * Tests
 * ---------------------------------------------------------------------------
 */

describe('GameController', () => {
  let store, renderer, soundManager, controller;

  /*
   * The engine mocks are module-level and shared by every test in this file, and
   * the beforeEach's vi.clearAllMocks() drops recorded calls, not
   * implementations — so an implementation swapped in by one test leaks into
   * every test after it, closure state and all. (The invalidCount test's
   * END_TURN counter is the sharp edge: left in place it ends every later turn
   * in game over.) Swap through override() and it is put back afterwards.
   */
  let restoreMocks = [];
  function override(mockFn, implementation) {
    const original = mockFn.getMockImplementation();
    restoreMocks.push(() => mockFn.mockImplementation(original));
    mockFn.mockImplementation(implementation);
  }

  /**
   * Undo them newest-first. A mock overridden twice in one test — a describe's
   * beforeEach and then the test itself narrowing it further, which several here
   * do — pushes two restores, and running them in registration order would end
   * on the FIRST override's implementation and leak exactly what this helper
   * exists to prevent.
   */
  function restoreOverrides() {
    for (let i = restoreMocks.length - 1; i >= 0; i--) restoreMocks[i]();
    restoreMocks = [];
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();

    store = createGameStore();
    renderer = createMockRenderer();
    soundManager = createMockSoundManager();
    controller = createGameController(store, renderer, soundManager);
  });

  afterEach(() => {
    restoreOverrides();
    vi.useRealTimers();
  });

  /*
   * -----------------------------------------------------------------------
   * startNewGame
   * -----------------------------------------------------------------------
   */

  describe('startNewGame', () => {
    it('creates a game and transitions to mapPreview', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });

      const state = store.getState();
      expect(state.screen).toBe('mapPreview');
      expect(state.gameState).toBeTruthy();
      expect(state.animationPhase).toBe('idle');
    });

    it('calls renderer.drawMap with game state', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(renderer.drawMap).toHaveBeenCalledTimes(1);
      expect(renderer.drawMap).toHaveBeenCalledWith(expect.objectContaining({ phase: 'playing' }));
    });

    it('preloads sounds', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(soundManager.loadAll).toHaveBeenCalledTimes(1);
    });

    it('threads custom aiAssignments into store config, keeping slot 0 human', async () => {
      const custom = [null, 'ai_strategist', 'ai_lookahead'];
      await controller.startNewGame({ playerCount: 3, spectator: false, aiAssignments: custom });

      expect(store.getState().config.aiAssignments).toEqual(custom);
      expect(store.getState().config.aiAssignments[0]).toBeNull();
    });

    it('loads the AI implementations named in aiAssignments', async () => {
      const { getAIImplementation } = await import('../../src/ai/aiConfig.js');

      await controller.startNewGame({
        playerCount: 3,
        spectator: false,
        aiAssignments: [null, 'ai_strategist', 'ai_lookahead'],
      });

      expect(getAIImplementation).toHaveBeenCalledWith('ai_strategist');
      expect(getAIImplementation).toHaveBeenCalledWith('ai_lookahead');
    });

    it('falls back to the store lineup when aiAssignments is omitted', async () => {
      const before = store.getState().config.aiAssignments;
      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(store.getState().config.aiAssignments).toEqual(before);
    });

    it('resolves a community: assignment through the loader + modern adapter', async () => {
      const { loadCommunityBot } = await import('../../src/arena/communityBots.js');
      const { adaptModernBot } = await import('../../src/arena/modernBotAdapter.js');

      await controller.startNewGame({
        playerCount: 3,
        spectator: false,
        aiAssignments: [null, 'community:bigintersmind/connector', 'ai_default'],
      });

      // The `community:` prefix is stripped before lookup, then reverse-adapted.
      expect(loadCommunityBot).toHaveBeenCalledWith('bigintersmind/connector');
      expect(adaptModernBot).toHaveBeenCalledWith(
        expect.any(Function),
        'community:bigintersmind/connector'
      );
    });

    it('falls back to ai_default and surfaces a notice when a community bot fails to load', async () => {
      const { loadCommunityBot } = await import('../../src/arena/communityBots.js');
      const { getAIImplementation } = await import('../../src/ai/aiConfig.js');
      loadCommunityBot.mockImplementationOnce(() => {
        throw new Error('compile failed');
      });

      await controller.startNewGame({
        playerCount: 3,
        spectator: false,
        aiAssignments: [null, 'community:broken/bot', 'ai_default'],
      });

      // The game still starts (fallback succeeded), not a crash back to title.
      expect(store.getState().screen).toBe('mapPreview');
      expect(getAIImplementation).toHaveBeenCalledWith('ai_default');

      // The player's discarded choice is surfaced, not silently swapped — and
      // the fallback is named the way the seat will be labeled in-game.
      const warnings = store.getState().aiLoadWarnings;
      expect(warnings).toEqual([
        'Player 2: community bot "broken/bot" could not load. Using Balanced AI instead.',
      ]);
    });

    /*
     * Per-seat display names (store.playerNames): the in-game text names an
     * opponent by its bot ("Conqueror is thinking...") rather than its seat
     * number, so the controller records the picker label of whatever actually
     * loaded in each seat.
     */
    describe('playerNames', () => {
      it('records the picker name of each built-in bot, and "You" for the human seat', async () => {
        await controller.startNewGame({
          playerCount: 4,
          spectator: false,
          aiAssignments: [null, 'ai_conqueror', 'ai_lookahead', 'ai_default'],
        });

        expect(store.getState().playerNames).toEqual([
          'You',
          'Conqueror',
          'Lookahead AI',
          'Balanced AI',
        ]);
      });

      it('names a community seat from the registry entry', async () => {
        const { getCommunityBotList } = await import('../../src/arena/communityBots.js');
        getCommunityBotList.mockReturnValueOnce([
          { id: 'bigintersmind/connector', name: 'Connector', author: 'x', description: '' },
        ]);

        await controller.startNewGame({
          playerCount: 2,
          spectator: false,
          aiAssignments: [null, 'community:bigintersmind/connector'],
        });

        expect(store.getState().playerNames).toEqual(['You', 'Connector']);
      });

      it('names the fallback bot — not the failed choice — when a community bot fails to load', async () => {
        const { loadCommunityBot } = await import('../../src/arena/communityBots.js');
        loadCommunityBot.mockImplementationOnce(() => {
          throw new Error('compile failed');
        });

        await controller.startNewGame({
          playerCount: 3,
          spectator: false,
          aiAssignments: [null, 'community:broken/bot', 'ai_blitz'],
        });

        // Seat 1 is really playing ai_default now; the label must say so.
        expect(store.getState().playerNames).toEqual(['You', 'Balanced AI', 'Blitz']);
      });

      it('names every seat by its bot in spectator mode (no human seat)', async () => {
        await controller.startNewGame({
          playerCount: 3,
          spectator: true,
          aiAssignments: [null, 'ai_survivor', 'ai_strategist'],
        });

        // The empty seat is filled with ai_default in spectator mode.
        expect(store.getState().playerNames).toEqual(['Balanced AI', 'Survivor', 'Strategist AI']);
      });

      it('names a failed built-in seat for the fallback and surfaces the swap', async () => {
        const { getAIImplementation } = await import('../../src/ai/aiConfig.js');
        // Seat 1's dynamic import rejects (a network blip, a stale deploy chunk);
        // the fallback load succeeds.
        getAIImplementation
          .mockRejectedValueOnce(new Error('chunk load failed'))
          .mockResolvedValueOnce(vi.fn(() => 0));

        await controller.startNewGame({
          playerCount: 3,
          spectator: false,
          aiAssignments: [null, 'ai_conqueror', 'ai_blitz'],
        });

        // The seat is labeled by what actually loaded — and the player is told,
        // in the same words the seat will use, that this isn't the bot they picked.
        expect(store.getState().playerNames).toEqual(['You', 'Balanced AI', 'Blitz']);
        expect(store.getState().aiLoadWarnings).toEqual([
          'Player 2: "Conqueror" could not load. Using Balanced AI instead.',
        ]);
      });

      it('labels a stale/unknown built-in id with what actually loads', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
          await controller.startNewGame({
            playerCount: 2,
            spectator: false,
            aiAssignments: [null, 'ai_removed_in_v9'],
          });
          // Neither resolver throws for an unknown id (both substitute ai_default),
          // so no player-facing notice — but the substitution is logged.
          expect(store.getState().playerNames).toEqual(['You', 'Balanced AI']);
          expect(store.getState().aiLoadWarnings).toEqual([]);
          expect(warn).toHaveBeenCalledWith(expect.stringContaining('ai_removed_in_v9'));
        } finally {
          warn.mockRestore();
        }
      });

      it('survives a NEW MAP (rejectMap keeps the lineup, so it keeps the names)', async () => {
        await controller.startNewGame({
          playerCount: 2,
          spectator: false,
          aiAssignments: [null, 'ai_lookahead'],
        });
        await controller.rejectMap();

        expect(store.getState().playerNames).toEqual(['You', 'Lookahead AI']);
      });

      it('is cleared with the rest of the per-game state on the way out', async () => {
        await controller.startNewGame({
          playerCount: 2,
          spectator: false,
          aiAssignments: [null, 'ai_lookahead'],
        });
        controller.goToTitle();
        expect(store.getState().playerNames).toEqual([]);
      });

      it('is cleared when a start fails back to the title', async () => {
        const { createGame } = await import('../../src/engine/index.js');
        await controller.startNewGame({
          playerCount: 2,
          spectator: false,
          aiAssignments: [null, 'ai_lookahead'],
        });
        createGame.mockImplementationOnce(() => {
          throw new Error('Map generation failed');
        });

        await controller.startNewGame({ playerCount: 2, spectator: false });

        expect(store.getState().screen).toBe('title');
        expect(store.getState().playerNames).toEqual([]);
      });

      it('is replaced wholesale by the next game (no stale seats from a larger lineup)', async () => {
        await controller.startNewGame({
          playerCount: 4,
          spectator: false,
          aiAssignments: [null, 'ai_conqueror', 'ai_blitz', 'ai_survivor'],
        });
        await controller.startNewGame({
          playerCount: 2,
          spectator: false,
          aiAssignments: [null, 'ai_lookahead'],
        });

        expect(store.getState().playerNames).toEqual(['You', 'Lookahead AI']);
      });

      /*
       * ...but not one moment before that next game exists. A SEAM PIN, not a
       * regression test: the store state it drives is one the UI cannot reach
       * today. HOME on the game-over card is the only control that starts a
       * game over a finished one, and it goes through goToTitle(), which empties
       * the lineup in the same setState that swaps the screen — so the card is
       * gone before startNewGame is called, and `screen: 'gameOver'` with a
       * lineup set is set up here by hand.
       *
       * What it pins is the rule for a future caller that does reach
       * startNewGame with a game still on screen: GameOverScreen reads
       * playerNames for "<name> wins!" and useAnnouncer has them in the deps of
       * its game-over effect, so emptying the lineup on the way in would degrade
       * that subtitle to "Player 2 wins!" and have the live region re-speak it
       * that way for the length of the AI load (#211 item-3 addendum).
       *
       * The finished game is modelled by the screen alone: nothing else
       * triggerGameOver writes is on this path.
       */
      it('leaves the lineup to the game that replaces it — a start never empties it ahead of time', async () => {
        await controller.startNewGame({
          playerCount: 2,
          spectator: false,
          aiAssignments: [null, 'ai_lookahead'],
        });
        store.setState({ screen: 'gameOver' });

        // Deliberately not awaited: this is the window the game-over card is
        // still on screen for.
        const starting = controller.startNewGame({
          playerCount: 2,
          spectator: false,
          aiAssignments: [null, 'ai_conqueror'],
        });

        expect(store.getState().screen).toBe('gameOver');
        expect(store.getState().playerNames).toEqual(['You', 'Lookahead AI']);

        await starting;

        // ...and they change with the screen, in the one setState.
        expect(store.getState().screen).toBe('mapPreview');
        expect(store.getState().playerNames).toEqual(['You', 'Conqueror']);
      });
    });

    it('resets to title screen on createGame failure', async () => {
      const { createGame } = await import('../../src/engine/index.js');
      createGame.mockImplementationOnce(() => {
        throw new Error('Map generation failed');
      });

      await controller.startNewGame({ playerCount: 2, spectator: false });

      const state = store.getState();
      expect(state.screen).toBe('title');
      expect(state.gameState).toBeNull();
    });
  });

  /*
   * -----------------------------------------------------------------------
   * acceptMap / rejectMap
   * -----------------------------------------------------------------------
   */

  describe('acceptMap', () => {
    it('transitions to playing screen and starts turn', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      const state = store.getState();
      expect(state.screen).toBe('playing');
    });

    it('sets awaitingInput for human player', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      expect(store.getState().awaitingInput).toBe('selectFrom');
    });
  });

  describe('rejectMap', () => {
    it('generates a new map and calls drawMap', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      renderer.drawMap.mockClear();

      await controller.rejectMap();

      expect(renderer.drawMap).toHaveBeenCalledTimes(1);
      expect(store.getState().screen).toBe('mapPreview');
    });

    it('resets to title on createGame failure', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });

      const { createGame } = await import('../../src/engine/index.js');
      createGame.mockImplementationOnce(() => {
        throw new Error('Map generation failed');
      });

      await controller.rejectMap();
      expect(store.getState().screen).toBe('title');
    });
  });

  /*
   * -----------------------------------------------------------------------
   * map size selection
   * -----------------------------------------------------------------------
   */

  describe('map size selection', () => {
    it('passes the resolved default (medium) dimensions to createGame', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(createGame).toHaveBeenCalledWith(
        expect.objectContaining({ mapWidth: 28, mapHeight: 32, maxAreas: 32 })
      );
    });

    it('resolves the chosen preset to engine dimensions (large)', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false, mapSize: 'large' });

      expect(createGame).toHaveBeenCalledWith(
        expect.objectContaining({ playerCount: 2, mapWidth: 36, mapHeight: 40, maxAreas: 48 })
      );
    });

    it('persists the chosen map size into store config', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false, mapSize: 'small' });

      expect(store.getState().config.mapSize).toBe('small');
    });

    it('rejectMap regenerates at the size the player chose', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false, mapSize: 'small' });
      createGame.mockClear();

      await controller.rejectMap();

      expect(createGame).toHaveBeenCalledWith(
        expect.objectContaining({ mapWidth: 20, mapHeight: 24, maxAreas: 20 })
      );
    });

    it('falls back to the store map size when the caller omits it', async () => {
      const { createGame } = await import('../../src/engine/index.js');
      store.setState({ config: { ...store.getState().config, mapSize: 'large' } });

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(createGame).toHaveBeenCalledWith(
        expect.objectContaining({ mapWidth: 36, mapHeight: 40, maxAreas: 48 })
      );
    });

    it('threads map size in spectator (AI vs AI) mode', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: true, mapSize: 'large' });

      expect(createGame).toHaveBeenCalledWith(
        expect.objectContaining({ mapWidth: 36, mapHeight: 40, maxAreas: 48 })
      );
    });
  });

  /*
   * -----------------------------------------------------------------------
   * difficulty selection
   * -----------------------------------------------------------------------
   */

  describe('difficulty selection', () => {
    it('persists the chosen difficulty in store config (#167)', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false, difficulty: 'hard' });
      expect(store.getState().config.difficulty).toBe('hard');
    });

    it('keeps the stored difficulty when the caller omits it', async () => {
      store.setState({ config: { ...store.getState().config, difficulty: 'easy' } });
      await controller.startNewGame({ playerCount: 2, spectator: false });
      expect(store.getState().config.difficulty).toBe('easy');
    });
  });

  /*
   * -----------------------------------------------------------------------
   * luck handicap (#179)
   * -----------------------------------------------------------------------
   */

  describe('luck handicap', () => {
    it('passes no handicap at the default (Normal) rung', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false, luck: 0 });

      expect(createGame).toHaveBeenCalledWith(expect.objectContaining({ handicap: null }));
    });

    it('passes no handicap when the caller omits luck entirely', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(createGame).toHaveBeenCalledWith(expect.objectContaining({ handicap: null }));
      expect(store.getState().config.luck).toBe(0);
    });

    it('hands the engine the human seat and the chosen level for each lucky rung', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      for (const level of [1, 2]) {
        createGame.mockClear();
        await controller.startNewGame({
          playerCount: 2,
          spectator: false,
          difficulty: 'custom',
          luck: level,
        });
        expect(createGame).toHaveBeenCalledWith(
          expect.objectContaining({ handicap: { playerId: 0, level } })
        );
      }
    });

    it('persists the chosen rung in store config', async () => {
      await controller.startNewGame({
        playerCount: 2,
        spectator: false,
        difficulty: 'custom',
        luck: 2,
      });
      expect(store.getState().config.luck).toBe(2);
    });

    it('keeps the stored rung when the caller omits it (under Custom)', async () => {
      const { createGame } = await import('../../src/engine/index.js');
      store.setState({ config: { ...store.getState().config, difficulty: 'custom', luck: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(createGame).toHaveBeenCalledWith(
        expect.objectContaining({ handicap: { playerId: 0, level: 1 } })
      );
      expect(store.getState().config.luck).toBe(1);
    });

    /*
     * Luck is a Custom-only setting: a preset's label is the whole truth about
     * the game it starts. The title screen resets the rung on a preset click,
     * but the controller is the seam every caller goes through, so the rule is
     * enforced here too — a rung passed (or left in the store) alongside a
     * preset plays as Normal and is stored as Normal.
     */
    it('plays — and stores — Normal when a rung arrives with a preset difficulty', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({
        playerCount: 2,
        spectator: false,
        difficulty: 'hard',
        luck: 2,
      });

      expect(createGame).toHaveBeenCalledWith(expect.objectContaining({ handicap: null }));
      expect(store.getState().config.luck).toBe(0);
    });

    it('does not inherit a stale stored Custom rung into a preset game', async () => {
      const { createGame } = await import('../../src/engine/index.js');
      store.setState({ config: { ...store.getState().config, difficulty: 'custom', luck: 2 } });

      // A caller that names a preset but omits luck — a rematch button, say.
      await controller.startNewGame({ playerCount: 2, spectator: false, difficulty: 'hard' });

      expect(createGame).toHaveBeenCalledWith(expect.objectContaining({ handicap: null }));
      expect(store.getState().config.luck).toBe(0);
    });

    it('forces the handicap off in spectator mode, but remembers the choice', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({
        playerCount: 2,
        spectator: true,
        difficulty: 'custom',
        luck: 2,
      });

      // No human seat to favour — an AI-vs-AI board is never handicapped.
      expect(createGame).toHaveBeenCalledWith(expect.objectContaining({ handicap: null }));
      expect(store.getState().humanPlayerIndex).toBeNull();
      // ...but the title screen gets the rung back on the next visit.
      expect(store.getState().config.luck).toBe(2);
    });

    it('rejectMap regenerates with the same handicap (NEW MAP is not a reset)', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({
        playerCount: 2,
        spectator: false,
        difficulty: 'custom',
        luck: 1,
      });
      createGame.mockClear();

      await controller.rejectMap();

      expect(createGame).toHaveBeenCalledWith(
        expect.objectContaining({ handicap: { playerId: 0, level: 1 } })
      );
    });

    it('rejectMap keeps a spectator board unhandicapped', async () => {
      const { createGame } = await import('../../src/engine/index.js');

      await controller.startNewGame({
        playerCount: 2,
        spectator: true,
        difficulty: 'custom',
        luck: 2,
      });
      createGame.mockClear();

      await controller.rejectMap();

      expect(createGame).toHaveBeenCalledWith(expect.objectContaining({ handicap: null }));
    });

    it('round-trips the rung through a title detour (#180)', async () => {
      await controller.startNewGame({
        playerCount: 2,
        spectator: false,
        difficulty: 'custom',
        luck: 2,
      });
      controller.goToTitle();
      expect(store.getState().config.luck).toBe(2);
    });

    /*
     * A rung off the ladder makes luckToHandicap throw. That has to surface on
     * the store's error path like every other start failure: START discards
     * startNewGame's promise, so an escaping rejection would just look like a
     * dead button, with the banner already cleared by the reset at the top.
     */
    describe('a rung that is not on the ladder', () => {
      let errorSpy;
      beforeEach(() => {
        errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      });
      afterEach(() => {
        errorSpy.mockRestore();
      });

      it('startNewGame resolves, shows an error, and starts nothing', async () => {
        const { createGame } = await import('../../src/engine/index.js');
        /*
         * Seeded with a real game first so there is a lineup for the bail to
         * empty. The UI cannot arrange this — START is only on the title screen,
         * where the names are already gone — so, like the seam pin above, this
         * is the "no route to the title leaves a game named behind it" rule
         * being held to rather than a state a player can reach.
         */
        await controller.startNewGame({ playerCount: 2, spectator: false });
        expect(store.getState().playerNames).not.toEqual([]);
        createGame.mockClear();

        await expect(
          controller.startNewGame({
            playerCount: 2,
            spectator: false,
            difficulty: 'custom',
            luck: 9,
          })
        ).resolves.toBeUndefined();

        const state = store.getState();
        expect(state.error).toMatch(/luck/i);
        expect(state.screen).toBe('title');
        expect(createGame).not.toHaveBeenCalled();
        // ...and the bad rung is never persisted.
        expect(state.config.luck).toBe(0);
        // ...and the seeded game's names go with it.
        expect(state.playerNames).toEqual([]);
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('[GameController]'),
          expect.any(Error)
        );
      });

      it('rejectMap resolves, shows an error, and regenerates nothing', async () => {
        const { createGame } = await import('../../src/engine/index.js');
        await controller.startNewGame({
          playerCount: 2,
          spectator: false,
          difficulty: 'custom',
          luck: 1,
        });
        store.setState({ config: { ...store.getState().config, luck: 9 } });
        createGame.mockClear();

        await expect(controller.rejectMap()).resolves.toBeUndefined();

        const state = store.getState();
        expect(state.error).toMatch(/luck/i);
        expect(state.screen).toBe('title');
        expect(createGame).not.toHaveBeenCalled();
        expect(state.config.luck).toBe(9);
        // A bounce to the title is a bounce to the title: the lineup names a
        // game that no longer exists, so it goes with it.
        expect(state.playerNames).toEqual([]);
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('[GameController]'),
          expect.any(Error)
        );
      });
    });
  });

  /*
   * -----------------------------------------------------------------------
   * goToTitle
   * -----------------------------------------------------------------------
   */

  describe('goToTitle', () => {
    it('resets to title screen', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.goToTitle();

      const state = store.getState();
      expect(state.screen).toBe('title');
      expect(state.gameState).toBeNull();
      expect(state.awaitingInput).toBeNull();
      expect(state.animationPhase).toBe('idle');
      expect(state.currentReplay).toBeNull();
    });

    it('backs out of the map preview without discarding the setup choices (#180)', async () => {
      await controller.startNewGame({
        playerCount: 4,
        spectator: false,
        mapSize: 'large',
        difficulty: 'hard',
        aiAssignments: [null, 'ai_conqueror', 'ai_blitz', 'ai_survivor'],
      });
      expect(store.getState().screen).toBe('mapPreview');

      controller.goToTitle();

      const state = store.getState();
      expect(state.screen).toBe('title');
      expect(state.gameState).toBeNull();
      // The title screen re-seeds itself from config, so the round-trip is lossless.
      expect(state.config).toMatchObject({
        playerCount: 4,
        mapSize: 'large',
        difficulty: 'hard',
        aiAssignments: [null, 'ai_conqueror', 'ai_blitz', 'ai_survivor'],
      });
    });
  });

  /*
   * -----------------------------------------------------------------------
   * Abandoning a game in progress (#181)
   * -----------------------------------------------------------------------
   */

  describe('quit to title', () => {
    const ATTACK_RESULT = {
      success: true,
      attackerRoll: { values: [6], total: 6 },
      defenderRoll: { values: [1], total: 1 },
    };

    /**
     * Hold the next battle animation open so a quit lands mid-roll, and make the
     * cancel mock do what the real BattleAnimation.cancel() does: resolve the
     * promise play() handed out. With a no-op cancel these tests would pass
     * while the controller left its caller awaiting a promise nobody resolves —
     * exactly the wedge cancel() exists to prevent.
     *
     * @returns {() => void} Release the held animation, as the ticker would.
     */
    function holdBattlePlay() {
      let finishBattle = () => {};
      renderer.battle.play.mockImplementation(
        () =>
          new Promise(resolve => {
            finishBattle = resolve;
          })
      );
      renderer.battle.cancel.mockImplementation(() => finishBattle());
      return () => finishBattle();
    }

    /**
     * Play up to the point where an AI attack is mid-animation.
     *
     * @param {Object} [options]
     * @param {boolean} [options.attackEndsGame] - The attack conquers the board.
     * @param {boolean} [options.eliminatesHuman] - The attack knocks the human out
     *   while the game plays on, which is the AI loop's in-flight hand-off to
     *   triggerGameOver(). Implies a non-spectator game, on the AI's turn.
     */
    async function startAIBattle({ attackEndsGame = false, eliminatesHuman = false } = {}) {
      const { runAI } = await import('../../src/engine/AIAdapter.js');
      const { createGame, getValidMoves, applyAction } = await import('../../src/engine/index.js');

      override(runAI, () => ({ from: 1, to: 2 }));
      override(getValidMoves, () => [{ from: 1, to: 2 }]);
      if (attackEndsGame) {
        override(applyAction, (state, action) => {
          if (action.type !== 'ATTACK') return state;
          return {
            ...state,
            phase: 'gameOver',
            winner: 0,
            history: [...state.history, { type: 'ATTACK', result: ATTACK_RESULT }],
          };
        });
      }
      if (eliminatesHuman) {
        // Start on the AI's turn — slot 0 is the human and would just wait for input.
        override(createGame, () => makeGameState({ currentPlayerIndex: 1 }));
        override(applyAction, (state, action) => {
          if (action.type !== 'ATTACK') return state;
          return {
            ...state,
            // The human is out, but the surviving AIs play on: phase stays 'playing'.
            players: state.players.map((p, i) => (i === 0 ? { ...p, eliminated: true } : p)),
            history: [...state.history, { type: 'ATTACK', result: ATTACK_RESULT }],
          };
        });
      }

      const finishBattle = holdBattlePlay();

      // Spectator by default: every seat is an AI, so player 0's turn runs the loop.
      await controller.startNewGame({ playerCount: 2, spectator: !eliminatesHuman });
      controller.acceptMap();
      await flushPromises();

      expect(renderer.battle.play).toHaveBeenCalled();
      return finishBattle;
    }

    it('opens and closes the confirm only while playing', async () => {
      controller.openQuitConfirm();
      expect(store.getState().quitConfirmOpen).toBe(false); // still on the title

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      controller.openQuitConfirm();
      expect(store.getState().quitConfirmOpen).toBe(true);

      controller.closeQuitConfirm();
      expect(store.getState().quitConfirmOpen).toBe(false);
      // Cancelling changes nothing else: the game is exactly where it was.
      expect(store.getState().screen).toBe('playing');
      expect(store.getState().gameState).toBeTruthy();
      expect(store.getState().awaitingInput).toBe('selectFrom');
    });

    it('confirming from the dialog returns to the title and closes it', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.openQuitConfirm();

      controller.goToTitle();

      expect(store.getState().screen).toBe('title');
      expect(store.getState().quitConfirmOpen).toBe(false);
      expect(store.getState().gameState).toBeNull();
    });

    it('ignores board clicks while the confirm is open', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      // Arm the attack first, so a click that slips through would preview a target.
      controller.handleTerritoryClick(1);
      expect(store.getState().awaitingInput).toBe('selectTo');
      controller.openQuitConfirm();

      controller.handleTerritoryClick(2); // area 2 is an enemy neighbour of 1
      expect(store.getState().attackPreview).toBeNull();
      expect(store.getState().selectedTo).toBeNull();

      expect(applyAction).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'ATTACK' })
      );
      // The half-made attack is untouched: cancelling the dialog resumes it.
      expect(store.getState().selectedFrom).toBe(1);
      expect(store.getState().awaitingInput).toBe('selectTo');
    });

    /*
     * The rules card is the quit confirm's screen-independent sibling: it opens
     * anywhere (there is a way in from the title, the board and the game-over
     * screen), it takes board input while it is up, and — unlike the confirm —
     * a game ending underneath it leaves it exactly where the player left it.
     */
    it('opens and closes the rules card from any screen', async () => {
      controller.openRules();
      expect(store.getState().rulesOpen).toBe(true); // on the title, unlike the confirm

      controller.closeRules();
      expect(store.getState().rulesOpen).toBe(false);

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      controller.openRules();
      expect(store.getState().rulesOpen).toBe(true);
      // Reading the rules changes nothing about the game underneath.
      expect(store.getState().screen).toBe('playing');
      expect(store.getState().awaitingInput).toBe('selectFrom');
    });

    it('ignores board clicks while the rules card is open', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      // Arm the attack first, so a click that slips through would preview a target.
      controller.handleTerritoryClick(1);
      expect(store.getState().awaitingInput).toBe('selectTo');
      controller.openRules();

      controller.handleTerritoryClick(2); // area 2 is an enemy neighbour of 1
      expect(store.getState().attackPreview).toBeNull();
      expect(store.getState().selectedTo).toBeNull();

      expect(applyAction).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'ATTACK' })
      );
      // The half-made attack is untouched: closing the card resumes it.
      expect(store.getState().selectedFrom).toBe(1);
      expect(store.getState().awaitingInput).toBe('selectTo');
    });

    it('cancels the pending next-turn timer so the title screen stays put', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      controller.endHumanTurn(); // schedules startTurn() ~100ms out
      await flushPromises();

      controller.goToTitle();
      await vi.runAllTimersAsync();

      // Without the cancel, startTurn() fires with a null gameState and reads
      // it as a finished game — bouncing the player onto the game-over screen.
      expect(store.getState().screen).toBe('title');
    });

    it('stops the in-flight dice animation', async () => {
      const finishBattle = await startAIBattle();

      controller.goToTitle();
      expect(renderer.battle.cancel).toHaveBeenCalled();

      finishBattle();
      await flushPromises();
    });

    it('drops the open confirm when the game ends underneath it', async () => {
      // The dialog does not pause play: an AI can finish the game while it is up.
      const finishBattle = await startAIBattle({ attackEndsGame: true });
      controller.openQuitConfirm();
      expect(store.getState().quitConfirmOpen).toBe(true);

      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().screen).toBe('gameOver');
      // Otherwise a later Spectate (back to 'playing') would resurrect a stale dialog.
      expect(store.getState().quitConfirmOpen).toBe(false);
    });

    /*
     * The game-over screen takes BoardFocus with it, and an element removed
     * while it holds focus fires no focusout in Firefox or jsdom — so nothing
     * else is going to close the mirror. Left set, it would point the ring at a
     * territory of a finished game over the attract board behind the card.
     */
    it('drops the board focus and its ring when the game ends underneath it', async () => {
      const finishBattle = await startAIBattle({ attackEndsGame: true });
      // Both halves of the mirror, as keyboard navigation would leave them.
      store.setState({ focusedAreaId: 3 });
      renderer.hexGrid.setFocusHighlight(3);

      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().screen).toBe('gameOver');
      expect(store.getState().focusedAreaId).toBeNull();
      expect(renderer.hexGrid.clearFocusHighlight).toHaveBeenCalled();
      // The ring is actually off the board behind the card, not merely asked to
      // be: since #211 item 3 this seam owns it alone — the post-attack clear it
      // follows leaves the focus layer up on purpose.
      expect(renderer.hexGrid.focusUp).toBe(false);
    });

    // Spectate is the same silent unmount from the other direction: the buttons
    // go with the human seat rather than with the screen.
    it('drops the board focus when the eliminated human hands over to spectate', async () => {
      const finishBattle = await startAIBattle({ eliminatesHuman: true });

      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();
      expect(store.getState().screen).toBe('gameOver');

      store.setState({ focusedAreaId: 3 });
      renderer.hexGrid.setFocusHighlight(3);
      renderer.hexGrid.clearFocusHighlight.mockClear();

      await controller.startSpectate();
      await flushPromises();

      expect(store.getState().screen).toBe('playing');
      expect(store.getState().humanPlayerIndex).toBeNull();
      expect(store.getState().focusedAreaId).toBeNull();
      /*
       * Store id and ring are paired inside this one function (#211 item 3):
       * nothing that ran before it can be relied on to have taken the ring down,
       * and the AI-vs-AI board it hands over to must not carry a white ring
       * around a territory nobody is steering.
       */
      expect(renderer.hexGrid.clearFocusHighlight).toHaveBeenCalled();
      expect(renderer.hexGrid.focusUp).toBe(false);
    });

    it('keeps the rules card up when the game ends underneath it', async () => {
      // The opposite call to the confirm above: the card is not about this game,
      // App mounts it outside the screen switch, and a player reading it when an
      // AI wins should not have it yanked away mid-sentence.
      const finishBattle = await startAIBattle({ attackEndsGame: true });
      controller.openRules();

      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().screen).toBe('gameOver');
      expect(store.getState().rulesOpen).toBe(true);
    });

    /*
     * The other side of that call. The card surviving a screen change is the
     * point, but `rulesOpen` gates every click and every keypress, so a card
     * left flagged open by something the player cannot see (a render that threw
     * inside the ErrorBoundary) would lock the game solid. Every seam that
     * starts or abandons a game therefore clears it — including the way out a
     * stuck player would reach for.
     */
    it('drops the card at the seams that start or abandon a game', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.openRules();

      controller.goToTitle();

      expect(store.getState().screen).toBe('title');
      expect(store.getState().rulesOpen).toBe(false);

      // And a new game never inherits one, however it got set.
      store.setState({ rulesOpen: true });
      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(store.getState().screen).toBe('mapPreview');
      expect(store.getState().rulesOpen).toBe(false);
    });

    it('a failed game start takes the card with it', async () => {
      const { createGame } = await import('../../src/engine/index.js');
      store.setState({ rulesOpen: true });
      override(createGame, () => {
        throw new Error('map generation blew up');
      });

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(store.getState().screen).toBe('title');
      expect(store.getState().rulesOpen).toBe(false);
    });

    it('abandoning mid-AI-turn drops the rest of the attack and the loop', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      // A non-terminal attack: the loop would otherwise take another move.
      const finishBattle = await startAIBattle();

      controller.goToTitle();
      applyAction.mockClear();
      renderer.hexGrid.clearSelectionHighlights.mockClear();

      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().screen).toBe('title');
      expect(store.getState().gameState).toBeNull();
      // Everything the rest of the iteration would have done to the title screen.
      expect(soundManager.play).not.toHaveBeenCalledWith('success');
      expect(soundManager.play).not.toHaveBeenCalledWith('fail');
      expect(renderer.playParticleEffect).not.toHaveBeenCalled();
      expect(applyAction).not.toHaveBeenCalled(); // no further move, no end of turn
      // The abandoned attack leaves no selection on the canvas behind the title.
      // (goToTitle already took the focus ring with it — this seam is mid-game.)
      expect(renderer.hexGrid.clearSelectionHighlights).toHaveBeenCalled();
    });

    it('abandoning the attack that eliminates the human skips the game-over hand-off', async () => {
      // Non-spectator: this is the one place the AI loop calls triggerGameOver mid-turn.
      const finishBattle = await startAIBattle({ eliminatesHuman: true });

      controller.goToTitle();

      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().screen).toBe('title');
      expect(store.getState().humanEliminated).toBe(false);
      expect(renderer.playCelebration).not.toHaveBeenCalled();
      expect(soundManager.play).not.toHaveBeenCalledWith('over');
      expect(soundManager.play).not.toHaveBeenCalledWith('success');
      expect(renderer.playParticleEffect).not.toHaveBeenCalled();
    });

    it('abandoning a human attack mid-roll does not re-arm input on the title', async () => {
      const finishBattle = holdBattlePlay();
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.handleTerritoryClick(1); // pick the attacker
      controller.handleTerritoryClick(2); // preview
      controller.confirmAttack();
      await flushPromises();
      expect(renderer.battle.play).toHaveBeenCalled();

      controller.goToTitle();

      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().screen).toBe('title');
      // Re-arming would leave the title screen listening for the next click of an
      // abandoned attack (and the sting would play over the menu).
      expect(store.getState().awaitingInput).toBeNull();
      expect(soundManager.play).not.toHaveBeenCalledWith('success');
      expect(renderer.playParticleEffect).not.toHaveBeenCalled();
    });

    it.each(['human', 'AI'])(
      'a late %s roll cannot erase a preview on a new board',
      async player => {
        let finishBattle;
        if (player === 'AI') {
          finishBattle = await startAIBattle();
        } else {
          finishBattle = holdBattlePlay();
          await controller.startNewGame({ playerCount: 2, spectator: false });
          controller.acceptMap();
          controller.handleTerritoryClick(1);
          controller.handleTerritoryClick(2);
          controller.confirmAttack();
          expect(renderer.battle.play).toHaveBeenCalled();
        }

        await controller.startNewGame({ playerCount: 2, spectator: false });
        controller.acceptMap();
        controller.handleTerritoryClick(1);
        controller.handleTerritoryClick(2);
        const preview = store.getState().attackPreview;
        expect(preview).toMatchObject({ from: 1, to: 2 });
        const lateRoll = renderer.battle.play.mock.results.at(-1).value;
        renderer.hexGrid.clearSelectionHighlights.mockClear();
        renderer.update.mockClear();
        finishBattle();
        await flushPromises();
        // The old game's roll really did finish, so the checks below are about its aftermath.
        await expect(lateRoll).resolves.toBeUndefined();
        expect(store.getState().attackPreview).toBe(preview);
        expect(store.getState().awaitingInput).toBe('selectTo');
        expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
        expect(renderer.playParticleEffect).not.toHaveBeenCalled();
        // The guard runs before the reveal: the old ownership never reaches the new board.
        expect(renderer.update).not.toHaveBeenCalled();
      }
    );

    /*
     * The live counterpart of the guard above. The engine commits an AI roll at
     * once (the store and the dice read the new board), but the canvas keeps the
     * board the dice were thrown on until both hands settle. The human path is
     * pinned in tests/ui/GameOverlay.test.js.
     */
    it('reveals an AI attack on the board only after its dice settle', async () => {
      const finishBattle = await startAIBattle();
      const { gameState: rolled, battleResult } = store.getState();
      expect(store.getState().animationPhase).toBe('battle');
      expect(battleResult.before).not.toBe(rolled);
      expect(renderer.update).not.toHaveBeenCalled();

      finishBattle();
      await flushPromises();

      expect(renderer.update).toHaveBeenCalledTimes(1);
      expect(renderer.update).toHaveBeenCalledWith(battleResult.before, rolled);
      // The loop has rolled its next attack, still unrevealed; release it on the way out.
      expect(renderer.battle.play).toHaveBeenCalledTimes(2);
      controller.goToTitle();
      await flushPromises();
    });

    it('abandoning the winning human attack mid-roll skips the game-over screen', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      override(applyAction, (state, action) => {
        if (action.type !== 'ATTACK') return state;
        return {
          ...state,
          phase: 'gameOver',
          winner: 0,
          history: [...state.history, { type: 'ATTACK', result: ATTACK_RESULT }],
        };
      });
      const finishBattle = holdBattlePlay();
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();
      await flushPromises();

      controller.goToTitle();

      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().screen).toBe('title');
      expect(store.getState().gameState).toBeNull();
      expect(renderer.playCelebration).not.toHaveBeenCalled();
      expect(soundManager.play).not.toHaveBeenCalledWith('over');
      expect(soundManager.play).not.toHaveBeenCalledWith('success');
    });

    it('quitting during the reinforcement flash does not schedule another turn', async () => {
      const { createGame, applyAction } = await import('../../src/engine/index.js');
      /*
       * The shared game state indexes areas by key; the reinforcement diff walks
       * `areas.length`, so this test needs a real array with a real dice change
       * to reach `await renderer.animateReinforcements()` at all.
       */
      const baseApplyAction = applyAction.getMockImplementation();
      override(createGame, () =>
        makeGameState({
          areas: [
            null,
            { owner: 0, dice: 3, neighborAreaIds: [2, 3] },
            { owner: 1, dice: 2, neighborAreaIds: [1, 3] },
            { owner: 0, dice: 1, neighborAreaIds: [1, 2] },
          ],
        })
      );
      override(applyAction, (state, action) => {
        const next = baseApplyAction(state, action);
        if (action.type !== 'END_TURN') return next;
        return { ...next, areas: next.areas.map((a, i) => (i === 1 && a ? { ...a, dice: 8 } : a)) };
      });

      let finishReinforcements;
      renderer.animateReinforcements.mockImplementation(
        () =>
          new Promise(resolve => {
            finishReinforcements = resolve;
          })
      );

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.endHumanTurn();
      await flushPromises();
      expect(renderer.animateReinforcements).toHaveBeenCalled();

      controller.goToTitle();

      finishReinforcements();
      await vi.runAllTimersAsync();
      await flushPromises();

      /*
       * The flash runs with animationPhase already 'idle', so QUIT is live across
       * it. Resuming would schedule startTurn() with a null gameState — which
       * reads as a finished game and lands on the game-over screen.
       */
      expect(store.getState().screen).toBe('title');
      expect(store.getState().gameState).toBeNull();
    });

    it('quitting during the win celebration leaves the title screen alone', async () => {
      let finishCelebration;
      renderer.playCelebration.mockImplementation(
        () =>
          new Promise(resolve => {
            finishCelebration = resolve;
          })
      );
      const finishBattle = await startAIBattle({ attackEndsGame: true });

      finishBattle();
      await flushPromises();
      expect(renderer.playCelebration).toHaveBeenCalled();

      controller.goToTitle();

      finishCelebration();
      await vi.runAllTimersAsync();
      await flushPromises();

      // The celebration holds 'playing' for 1.5s, so the quit lands inside it.
      expect(store.getState().screen).toBe('title');
      expect(store.getState().gameState).toBeNull();
      expect(store.getState().currentReplay).toBeNull();
      expect(soundManager.play).not.toHaveBeenCalledWith('over');
    });

    it.each(['celebration', 'battle', 'reinforcement'])(
      'starts a new AI turn before an abandoned %s finishes and keeps its guard',
      async animation => {
        const { createGame, getValidMoves, applyAction } = await import(
          '../../src/engine/index.js'
        );
        const { runAI } = await import('../../src/engine/AIAdapter.js');
        let finishPrevious;
        const defer = () =>
          new Promise(resolve => {
            finishPrevious = resolve;
          });

        if (animation === 'celebration') {
          renderer.playCelebration.mockImplementationOnce(defer);
          const finishBattle = await startAIBattle({ attackEndsGame: true });
          finishBattle();
          await flushPromises();
        } else if (animation === 'battle') {
          finishPrevious = await startAIBattle();
          renderer.battle.cancel.mockImplementationOnce(() => {}); // delayed cancellation
        } else {
          const base = applyAction.getMockImplementation();
          applyAction.mockImplementationOnce((state, action) => {
            const next = base(state, action);
            const areas = [...next.areas];
            areas[1] = { ...areas[1], dice: 4 };
            return { ...next, areas };
          });
          renderer.animateReinforcements.mockImplementationOnce(defer);
          await controller.startNewGame({ playerCount: 2, spectator: true });
          controller.acceptMap();
        }
        expect(finishPrevious).toBeTypeOf('function');
        controller.goToTitle();
        restoreOverrides();

        // A new daily opens on seat 1. Keep its first battle in flight while
        // the previous game's outstanding animation resolves.
        const move = { from: 2, to: 1 };
        override(createGame, () => makeGameState({ currentPlayerIndex: 1 }));
        override(getValidMoves, () => [move]);
        override(runAI, state => (state.history.length ? null : move));
        runAI.mockClear();
        const finishCurrent = holdBattlePlay();
        await controller.startDailyGame('2026-09-07');
        controller.acceptMap();
        expect(runAI).toHaveBeenCalledTimes(1);
        expect(store.getState().animationPhase).toBe('battle');
        const currentBattle = store.getState().battleResult;

        // From here until finishCurrent() nothing may draw: the new battle is still held.
        renderer.update.mockClear();
        finishPrevious();
        await vi.advanceTimersByTimeAsync(150);
        expect(store.getState().battleResult).toBe(currentBattle);
        expect(store.getState().screen).toBe('playing');
        expect(soundManager.play).not.toHaveBeenCalledWith('over');
        // For 'battle' this is the AI loop's guard ahead of its reveal: the abandoned
        // roll must not paint the old game's board over the new one.
        expect(renderer.update).not.toHaveBeenCalled();

        // A repeated start while the current battle is pending must be ignored.
        controller.acceptMap();
        expect(runAI).toHaveBeenCalledTimes(1);
        finishCurrent();
        await vi.advanceTimersByTimeAsync(150);
        expect(store.getState().awaitingInput).toBe('selectFrom');
        expect(store.getState().gameState.history.map(action => action.type)).toEqual([
          'ATTACK',
          'END_TURN',
        ]);
      }
    );

    it('the next game after a mid-battle quit still runs its AI', async () => {
      const { runAI } = await import('../../src/engine/AIAdapter.js');
      await startAIBattle();

      controller.goToTitle(); // cancel() releases the roll the AI loop is awaiting
      await flushPromises();

      // The second game should immediately run its own AI.
      override(runAI, () => null); // end the turn immediately this time
      renderer.battle.play.mockImplementation(async () => {});
      renderer.battle.cancel.mockImplementation(() => {});
      runAI.mockClear();

      await controller.startNewGame({ playerCount: 2, spectator: true });
      controller.acceptMap();
      await flushPromises();

      expect(runAI).toHaveBeenCalled();
    });

    it('clears the board highlight and keyboard focus a half-made attack left behind', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.handleTerritoryClick(1); // gold outline on the canvas
      store.setState({ focusedAreaId: 1 }); // as keyboard navigation would
      renderer.hexGrid.setFocusHighlight(1); // ...and the ring the mirror paints
      renderer.hexGrid.clearHighlights.mockClear();

      controller.goToTitle();

      // drawMap() doesn't clear highlights, so the outline would sit over the attract board.
      expect(renderer.hexGrid.clearHighlights).toHaveBeenCalled();
      expect(store.getState().focusedAreaId).toBeNull();
      /*
       * Quit is the one seam that still takes EVERY layer down — it nulls the
       * store id in the same breath, which is what earns it the full
       * clearHighlights() the mid-game seams no longer use (#211 item 3).
       */
      expect(renderer.hexGrid.focusUp).toBe(false);
    });

    it('an engine failure on the way to the title takes the confirm with it', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      const baseApplyAction = applyAction.getMockImplementation();
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.openQuitConfirm();
      override(applyAction, (state, action) => {
        if (action.type === 'END_TURN') throw new Error('engine blew up');
        return baseApplyAction(state, action);
      });

      controller.endHumanTurn();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().screen).toBe('title');
      // Otherwise the next game opens with "Abandon this game?" already up.
      expect(store.getState().quitConfirmOpen).toBe(false);
    });

    it('a failed game start takes the confirm with it', async () => {
      const { createGame } = await import('../../src/engine/index.js');
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.openQuitConfirm();
      override(createGame, () => {
        throw new Error('map generation blew up');
      });

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(store.getState().screen).toBe('title');
      expect(store.getState().quitConfirmOpen).toBe(false);
    });

    it('a new game never inherits an open confirm or a stale focus', async () => {
      /*
       * Belt and braces, both halves: whatever left these set, the new game
       * starts clean. startNewGame nulls the store id and clears the ring in
       * the same function rather than trusting the route in (#211 item 3) — and
       * the drawMap that follows retraces every border and rescales, so a ring
       * that survived would be last game's geometry at this game's scale.
       */
      store.setState({ quitConfirmOpen: true, focusedAreaId: 3 });
      renderer.hexGrid.setFocusHighlight(3);

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(store.getState().quitConfirmOpen).toBe(false);
      expect(store.getState().focusedAreaId).toBeNull();
      expect(renderer.hexGrid.clearFocusHighlight).toHaveBeenCalled();
      expect(renderer.hexGrid.focusUp).toBe(false);
    });
  });

  describe('goToReplay', () => {
    it.each(['arena', 'tournament', 'onlineLeaderboard'])(
      'returns to %s after watching',
      origin => {
        store.setState({ screen: origin });
        controller.goToReplay({ actions: [] });
        expect(store.getState().replayOrigin).toBe(origin);
        controller.goBackFromReplay();
        expect(store.getState()).toMatchObject({
          screen: origin,
          currentReplay: null,
          replayOrigin: null,
        });
      }
    );

    it('transitions to replay screen with replay data', () => {
      const fakeReplay = { version: 1, config: {}, actions: [], metadata: {} };
      controller.goToReplay(fakeReplay);
      const state = store.getState();
      expect(state.screen).toBe('replay');
      expect(state.currentReplay).toBe(fakeReplay);
    });

    it('clears currentReplay when returning to title', () => {
      const fakeReplay = { version: 1, config: {}, actions: [], metadata: {} };
      controller.goToReplay(fakeReplay);
      controller.goToTitle();
      expect(store.getState().currentReplay).toBeNull();
      expect(store.getState().screen).toBe('title');
    });
  });

  /*
   * -----------------------------------------------------------------------
   * updateReplayBoard
   * -----------------------------------------------------------------------
   */

  describe('updateReplayBoard', () => {
    const grid = { width: 28, height: 32 };
    const stateA = { grid, areas: [null, { owner: 0 }] };
    const stateB = { grid, areas: [null, { owner: 1 }] };

    it('draws the full map on the first call', () => {
      controller.updateReplayBoard(stateA);

      expect(renderer.drawMap).toHaveBeenCalledTimes(1);
      expect(renderer.drawMap).toHaveBeenCalledWith(stateA);
      expect(renderer.update).not.toHaveBeenCalled();
    });

    it('uses incremental update for consecutive steps of the same game', () => {
      controller.updateReplayBoard(stateA);
      controller.updateReplayBoard(stateB);

      expect(renderer.drawMap).toHaveBeenCalledTimes(1);
      expect(renderer.update).toHaveBeenCalledTimes(1);
      expect(renderer.update).toHaveBeenCalledWith(stateA, stateB);
    });

    it('redraws the full map when the grid changes (new replay)', () => {
      const otherGameState = { grid: { width: 28, height: 32 }, areas: [null, { owner: 0 }] };

      controller.updateReplayBoard(stateA);
      controller.updateReplayBoard(otherGameState);

      expect(renderer.drawMap).toHaveBeenCalledTimes(2);
      expect(renderer.update).not.toHaveBeenCalled();
    });

    it('redraws the full map after leaving the replay viewer', () => {
      controller.updateReplayBoard(stateA);
      controller.goBackFromReplay();
      controller.updateReplayBoard(stateB);

      expect(renderer.drawMap).toHaveBeenCalledTimes(2);
      expect(renderer.update).not.toHaveBeenCalled();
    });

    it('restores the live board exactly once before spectating after a game-over replay', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      const live = store.getState().gameState;
      store.setState({
        screen: 'gameOver',
        humanEliminated: true,
        currentReplay: { version: 1, config: {}, actions: [] },
      });
      controller.viewGameReplay();
      controller.updateReplayBoard(stateA);
      controller.updateReplayBoard(stateB);
      renderer.drawMap.mockClear();
      renderer.update.mockClear();

      controller.goBackFromReplay();
      expect(store.getState().screen).toBe('gameOver');
      expect(store.getState().gameState).toBe(live);
      expect(renderer.drawMap).toHaveBeenCalledTimes(1);
      expect(renderer.drawMap).toHaveBeenCalledWith(live);
      await controller.startSpectate();
      expect(renderer.drawMap).toHaveBeenCalledTimes(1);
      expect(renderer.update).toHaveBeenCalledWith(live, store.getState().gameState);
    });

    it('restores the board on Back even if a failed step invalidated the frame cache', () => {
      const live = makeGameState();
      store.setState({ screen: 'gameOver', gameState: live, currentReplay: {} });
      controller.viewGameReplay();
      controller.updateReplayBoard(stateA);
      renderer.update.mockImplementationOnce(() => {
        throw new Error('lost frame');
      });
      expect(() => controller.updateReplayBoard(stateB)).toThrow('Failed to render');
      controller.goBackFromReplay();
      expect(renderer.drawMap).toHaveBeenLastCalledWith(live);
      expect(store.getState()).toMatchObject({ screen: 'gameOver', error: null });
    });

    it('leaves History after a failed redraw and requires a full board before Spectate', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      const live = store.getState().gameState;
      store.setState({ screen: 'gameOver', humanEliminated: true, currentReplay: {} });
      controller.viewGameReplay();
      controller.updateReplayBoard(stateA);
      const fail = () => {
        throw new Error('canvas unavailable');
      };
      renderer.drawMap.mockImplementationOnce(fail).mockImplementationOnce(fail);
      controller.goBackFromReplay();
      expect(store.getState()).toMatchObject({
        screen: 'gameOver',
        replayOrigin: null,
        error: expect.stringContaining('redraw'),
      });
      await controller.startSpectate();
      expect(store.getState()).toMatchObject({ screen: 'gameOver', humanEliminated: true });
      expect(renderer.update).not.toHaveBeenCalled();
      await controller.startSpectate();
      expect(renderer.drawMap).toHaveBeenLastCalledWith(live);
      expect(store.getState()).toMatchObject({ screen: 'playing', error: null });
      expect(renderer.update).toHaveBeenCalledWith(live, store.getState().gameState);
    });

    it('skips restoring the map if Back was pressed before the replay drew a frame', () => {
      store.setState({ screen: 'gameOver', gameState: makeGameState(), currentReplay: {} });
      controller.viewGameReplay();
      controller.goBackFromReplay();
      expect(store.getState().screen).toBe('gameOver');
      expect(renderer.drawMap).not.toHaveBeenCalled();
    });

    it('diffs each step against the previous one, not the first frame', () => {
      const stateC = { grid, areas: [null, { owner: 2 }] };
      controller.updateReplayBoard(stateA);
      controller.updateReplayBoard(stateB);
      controller.updateReplayBoard(stateC);

      // Each step must advance the cached "prev": B diffs vs A, C diffs vs B.
      expect(renderer.update).toHaveBeenNthCalledWith(1, stateA, stateB);
      expect(renderer.update).toHaveBeenNthCalledWith(2, stateB, stateC);
    });

    it('re-throws a render failure and recovers with a full redraw on the next step', () => {
      renderer.update.mockImplementationOnce(() => {
        throw new Error('pixi blew up');
      });
      controller.updateReplayBoard(stateA); // full draw, caches stateA
      expect(() => controller.updateReplayBoard(stateB)).toThrow(
        'Failed to render the game board for this replay step.'
      );

      // The failed update() cleared the cached state, so the next step must
      // take the full-drawMap branch rather than diffing against a stale frame.
      const stateC = { grid, areas: [null, { owner: 2 }] };
      controller.updateReplayBoard(stateC);
      expect(renderer.drawMap).toHaveBeenCalledTimes(2);
      expect(renderer.drawMap).toHaveBeenLastCalledWith(stateC);
    });
  });

  /*
   * -----------------------------------------------------------------------
   * handleTerritoryClick
   * -----------------------------------------------------------------------
   */

  describe('handleTerritoryClick', () => {
    beforeEach(async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      // Now: screen='playing', awaitingInput='selectFrom', humanPlayerIndex=0
    });

    /*
     * areaId 0 is WATER: the hit test found no territory under the pointer, and
     * the canvas handler forwards it like any other click. It cancels a
     * half-made attack — clicking off the board is a plain way to say "not that
     * one after all" — and does nothing at all otherwise (#211 follow-up 16).
     */
    it('cancels a half-made attack on a click in the water', () => {
      controller.handleTerritoryClick(1); // pick a source
      // A keyboard cursor parked on a territory, ring up.
      store.setState({ focusedAreaId: 3 });
      renderer.hexGrid.setFocusHighlight(3);
      renderer.hexGrid.clearSelectionHighlights.mockClear();
      renderer.hexGrid.setCandidateHighlights.mockClear();
      renderer.hexGrid.clearFocusHighlight.mockClear();

      controller.handleTerritoryClick(0);

      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(store.getState().selectedFrom).toBeNull();
      expect(renderer.hexGrid.clearSelectionHighlights).toHaveBeenCalled();
      // Sources on offer again, not the abandoned source's targets.
      expect(renderer.hexGrid.setCandidateHighlights).toHaveBeenCalledWith([1], 'attacker');
      /*
       * ...and the keyboard's cursor is untouched. The ring does come down on a
       * real water click, but the browser takes it down by blurring the board to
       * <body> — this layer must not, or a keyboard player who clicks off the
       * board loses their place twice over (KeyboardController's header, and
       * canvasPointer's).
       */
      expect(store.getState().focusedAreaId).toBe(3);
      expect(renderer.hexGrid.focusUp).toBe(true);
      expect(renderer.hexGrid.clearFocusHighlight).not.toHaveBeenCalled();
    });

    it('does nothing on a water click with no attack half-made', () => {
      renderer.hexGrid.clearSelectionHighlights.mockClear();
      renderer.hexGrid.setCandidateHighlights.mockClear();
      renderer.hexGrid.clearCandidateHighlights.mockClear();

      controller.handleTerritoryClick(0);

      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(store.getState().selectedFrom).toBeNull();
      // Not even a repaint: nothing was cancelled, so nothing was recomputed.
      expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
      expect(renderer.hexGrid.setCandidateHighlights).not.toHaveBeenCalled();
      expect(renderer.hexGrid.clearCandidateHighlights).not.toHaveBeenCalled();
    });

    /*
     * Water answers to the same gates as a territory, which is why the branch
     * sits below them: cancelling is the player acting on their own turn, so an
     * AI's turn and a running animation own the board just as completely for a
     * click on nothing as for a click on something.
     */
    it('ignores a water click on the AI turn', () => {
      controller.handleTerritoryClick(1);
      const gs = store.getState().gameState;
      store.setState({ gameState: { ...gs, currentPlayerIndex: 1 } });
      renderer.hexGrid.clearSelectionHighlights.mockClear();

      controller.handleTerritoryClick(0);

      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(store.getState().selectedFrom).toBe(1);
      expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
    });

    it('ignores a water click while an animation owns the board', () => {
      controller.handleTerritoryClick(1);
      store.setState({ animationPhase: 'battle' });
      renderer.hexGrid.clearSelectionHighlights.mockClear();

      controller.handleTerritoryClick(0);

      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(store.getState().selectedFrom).toBe(1);
      expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
    });

    /*
     * ...and under a modal, for the same reason. The dialog's scrim eats the
     * press in the browser, so this holds the branch to its shape rather than
     * covering a live path — but the shape is what the comment on it claims,
     * and all four gates are worth a line rather than only the two a water
     * click can reach in a running game.
     */
    it('ignores a water click while the quit confirm is open', () => {
      controller.handleTerritoryClick(1);
      store.setState({ quitConfirmOpen: true });
      renderer.hexGrid.clearSelectionHighlights.mockClear();

      controller.handleTerritoryClick(0);

      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(store.getState().selectedFrom).toBe(1);
      expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
    });

    /*
     * The screen gate, and this one is live rather than shape-holding: the
     * canvas listener is attached for the life of the page and the board stays
     * drawn under the map preview, so a press on it really does arrive here with
     * the screen moved on and a gameState still in the store. (Under the
     * attract-mode menus it stops a line earlier — goToTitle nulls the
     * gameState.)
     */
    it('ignores a water click once the screen has moved on', () => {
      controller.handleTerritoryClick(1);
      store.setState({ screen: 'mapPreview' });
      renderer.hexGrid.clearSelectionHighlights.mockClear();

      controller.handleTerritoryClick(0);

      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(store.getState().selectedFrom).toBe(1);
      expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
    });

    it('ignores clicks when not on playing screen', () => {
      store.setState({ screen: 'title' });
      controller.handleTerritoryClick(1);
      expect(store.getState().selectedFrom).toBeNull();
    });

    it('ignores clicks when not human turn', () => {
      const gs = store.getState().gameState;
      store.setState({ gameState: { ...gs, currentPlayerIndex: 1 } });
      controller.handleTerritoryClick(1);
      expect(store.getState().selectedFrom).toBeNull();
    });

    /*
     * The settings dropdown is the one overlay the keys respect that the pointer
     * does not (#211 item 8). It has no scrim, and the canvas's own pointerdown
     * handler runs before the panel's document-level click-outside closes it, so
     * a guard here would swallow the very click that dismisses the dropdown —
     * the player would click once to close it and again to select. The click
     * lands; KeyboardController's tests pin the keys standing down.
     */
    it('lets a click land while the settings dropdown is open', () => {
      store.setState({ settingsOpen: true });

      controller.handleTerritoryClick(1);

      expect(store.getState().selectedFrom).toBe(1);
      expect(store.getState().awaitingInput).toBe('selectTo');
    });

    it('selects a valid attack source territory', () => {
      controller.handleTerritoryClick(1); // area 1: owned by player 0, 3 dice

      expect(store.getState().selectedFrom).toBe(1);
      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(renderer.hexGrid.setHighlight).toHaveBeenCalledWith('from', 1);
    });

    // The click counts no dice of its own since #204: area 3 is rejected because
    // the move list omits it, which is the same mechanism as the dead-end tests
    // below. The dice half of the rule lives in the engine's getValidMoves, and
    // is exercised through the real one in BoardFocus.test.js.
    it('rejects a source the move list does not offer, however many dice it shows', () => {
      controller.handleTerritoryClick(3); // area 3: owned by player 0, 1 die

      expect(store.getState().selectedFrom).toBeNull();
      expect(store.getState().awaitingInput).toBe('selectFrom');
    });

    it('rejects selecting enemy territory as source', () => {
      controller.handleTerritoryClick(2); // area 2: owned by player 1

      expect(store.getState().selectedFrom).toBeNull();
    });

    it('requires Roll dice when reselecting a target is turned off', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      store.setState({ preferences: { rollOnReselect: 'off' } });
      const before = store.getState();
      controller.handleTerritoryClick(1); // select from
      controller.handleTerritoryClick(2); // preview
      const preview = store.getState().attackPreview;
      expect(store.getState()).toMatchObject({
        awaitingInput: 'selectTo',
        selectedFrom: 1,
        selectedTo: 2,
        animationPhase: 'idle',
        battleResult: null,
        candidateAreas: [2],
        attackPreview: {
          from: 1,
          to: 2,
          attacker: 0,
          defender: 1,
          attackerDice: 3,
          defenderDice: 2,
          currentReinforcements: 2,
          projectedReinforcements: 3,
        },
      });
      expect(renderer.hexGrid.setHighlight).toHaveBeenLastCalledWith('to', 2);
      expect(renderer.hexGrid.candidatesUp).toBe(true);
      // Repeated taps leave the very same preview available to the button.
      controller.handleTerritoryClick(2);
      expect(store.getState().attackPreview).toBe(preview);
      expect(store.getState().gameState).toBe(before.gameState);
      expect(store.getState().matchJournal).toBe(before.matchJournal);
      expect(applyAction).not.toHaveBeenCalled();
      expect(renderer.battle.play).not.toHaveBeenCalled();

      controller.confirmAttack();
      expect(store.getState().attackPreview).toBeNull();

      // Let animation complete
      await vi.runAllTimersAsync();

      expect(applyAction).toHaveBeenCalledTimes(1);
      expect(applyAction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'ATTACK', from: 1, to: 2 })
      );
    });

    it('compares legal targets while retaining every candidate, then rolls only the last one', async () => {
      const { applyAction, getValidMoves } = await import('../../src/engine/index.js');
      const gs = store.getState().gameState;
      const areas = [...gs.areas, { size: 1, owner: 1, dice: 5, neighborAreaIds: [1] }];
      areas[1] = { ...areas[1], neighborAreaIds: [2, 3, 4] };
      store.setState({ gameState: { ...gs, areas } });
      override(getValidMoves, () => [
        { from: 1, to: 2 },
        { from: 1, to: 4 },
      ]);
      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      const first = store.getState().attackPreview;
      controller.handleTerritoryClick(4);
      expect(store.getState()).toMatchObject({
        candidateAreas: [2, 4],
        selectedFrom: 1,
        selectedTo: 4,
        attackPreview: { from: 1, to: 4, defenderDice: 5 },
      });
      expect(store.getState().attackPreview.probability).toBeLessThan(first.probability);
      expect(renderer.hexGrid.setHighlight).toHaveBeenLastCalledWith('to', 4);
      expect(applyAction).not.toHaveBeenCalled();
      await controller.handleTerritoryClick(4);
      expect(applyAction).toHaveBeenCalledTimes(1);
      expect(applyAction).toHaveBeenCalledWith(expect.anything(), {
        type: 'ATTACK',
        from: 1,
        to: 4,
      });
    });

    it('allows reselecting own territory during selectTo phase', async () => {
      const { getValidMoves } = await import('../../src/engine/index.js');
      // Area 3 needs BOTH halves of the rule to be a source since #204: a second
      // die, and an attack of its own in the engine's move list. Bumping the dice
      // alone leaves it the dead end the test below this one pins.
      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: [...gs.areas.slice(0, 3), { ...gs.areas[3], dice: 2 }],
        },
      });
      override(getValidMoves, () => [
        { from: 1, to: 2, attackerDice: 3, defenderDice: 2 },
        { from: 3, to: 2, attackerDice: 2, defenderDice: 2 },
      ]);

      controller.handleTerritoryClick(1); // select from area 1
      expect(store.getState().selectedFrom).toBe(1);

      controller.handleTerritoryClick(2);
      expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 2 });
      controller.handleTerritoryClick(3); // re-select own area 3 (now 2 dice)
      expect(store.getState().selectedFrom).toBe(3);
      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(store.getState().selectedTo).toBeNull();
      expect(store.getState().attackPreview).toBeNull();
    });

    it('rejects non-adjacent target', () => {
      // area 1's neighbors are [2, 3]; we need an area not in that list
      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: {
            ...gs.areas,
            4: { owner: 1, dice: 2, neighborAreaIds: [5] },
          },
        },
      });

      controller.handleTerritoryClick(1); // select from
      controller.handleTerritoryClick(4); // non-adjacent target

      // Should still be in selectTo phase, no attack executed
      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(store.getState().attackPreview).toBeNull();
      expect(store.getState().selectedTo).toBeNull();
    });

    /*
     * The target half of one rule (#204): the source must have a move to THIS
     * territory in the engine's list, which is strictly more than being next
     * door to it. Area 4 is adjacent to the armed area 1 and belongs to the
     * opponent, and the move list still does not offer it — an adjacency check
     * would let the click through to applyAction and take the rule on trust
     * from the earlier click.
     */
    it('rejects an adjacent enemy the move list does not offer', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: {
            ...gs.areas,
            1: { ...gs.areas[1], neighborAreaIds: [2, 3, 4] },
            4: { owner: 1, dice: 2, neighborAreaIds: [1] },
          },
        },
      });

      controller.handleTerritoryClick(1);
      applyAction.mockClear();
      controller.handleTerritoryClick(4); // adjacent, enemy — but not in the move list

      expect(applyAction).not.toHaveBeenCalled();
      expect(store.getState().attackPreview).toBeNull();
      expect(store.getState().selectedTo).toBeNull();
      expect(store.getState().awaitingInput).toBe('selectTo');
    });

    it('rejects clicks during animation (C1 fix)', () => {
      store.setState({ animationPhase: 'battle' });

      controller.handleTerritoryClick(1);
      expect(store.getState().selectedFrom).toBeNull();
    });

    /*
     * #204, both halves. Two dice are not enough to attack with — the attacker
     * also needs a live enemy next door, which is what getValidMoves has always
     * meant by a move and what the board hints have outlined since #196. A
     * click that asked only for the dice would accept a territory that can never
     * reach anything: nothing beside it is an enemy, so no click from it can ever
     * become an attack and the only way out is to pick another source — the board
     * outlining a stricter set than the click accepts. Area 3 with a second die
     * and only area 1 (their own) beside it is exactly that dead end.
     */
    function makeDeadEnd() {
      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: { ...gs.areas, 3: { owner: 0, dice: 2, neighborAreaIds: [1] } },
        },
      });
    }

    it('rejects a source with 2+ dice and no enemy neighbor', () => {
      makeDeadEnd();
      renderer.hexGrid.setHighlight.mockClear();
      soundManager.play.mockClear();

      controller.handleTerritoryClick(3);

      expect(store.getState().selectedFrom).toBeNull();
      expect(store.getState().awaitingInput).toBe('selectFrom');
      // A silent return like its siblings: nothing selected, nothing painted,
      // no click sound — the board is exactly where the player left it.
      expect(renderer.hexGrid.setHighlight).not.toHaveBeenCalled();
      expect(soundManager.play).not.toHaveBeenCalledWith('click');
    });

    it('leaves the current selection alone when a dead-end territory is clicked mid-selection', () => {
      makeDeadEnd();

      controller.handleTerritoryClick(1); // a real source
      expect(store.getState().selectedFrom).toBe(1);
      renderer.hexGrid.setHighlight.mockClear();
      renderer.hexGrid.clearSelectionHighlights.mockClear();
      soundManager.play.mockClear();

      controller.handleTerritoryClick(3); // ...and the dead end, as a re-pick

      // The rejected re-pick changes nothing: area 1 is still armed and its
      // targets are still the offer on the board.
      expect(store.getState().selectedFrom).toBe(1);
      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(renderer.hexGrid.setHighlight).not.toHaveBeenCalled();
      expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
      expect(soundManager.play).not.toHaveBeenCalledWith('click');
    });
  });

  describe('attack preview controls', () => {
    let applyAction, getValidMoves;
    beforeEach(async () => {
      ({ applyAction, getValidMoves } = await import('../../src/engine/index.js'));
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 2 });
    });

    it('spends the preview once on reselect, even if another tap or Roll dice follows', async () => {
      const roll = controller.handleTerritoryClick(2);
      expect(store.getState().attackPreview).toBeNull();
      controller.handleTerritoryClick(2);
      controller.confirmAttack();
      await roll;
      expect(applyAction).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        type: 'ATTACK',
        from: 1,
        to: 2,
      });
    });

    it('reads the current preference when reselecting, even before the store mirror updates', async () => {
      let mode = 'off';
      const managed = createGameController(store, renderer, soundManager, {
        get: key => (key === 'rollOnReselect' ? mode : 'on'),
        effectiveReducedMotion: () => true,
      });
      managed.handleTerritoryClick(1);
      managed.handleTerritoryClick(2);
      const preview = store.getState().attackPreview;
      managed.handleTerritoryClick(2);
      expect(applyAction).not.toHaveBeenCalled();
      expect(store.getState().attackPreview).toBe(preview);
      mode = 'on';
      await managed.handleTerritoryClick(2);
      expect(applyAction).toHaveBeenCalledOnce();
    });

    it.each([
      { screen: 'title' },
      { animationPhase: 'battle' },
      { awaitingInput: null },
      { humanPlayerIndex: null },
      { humanPlayerIndex: 1 },
      { quitConfirmOpen: true },
      { rulesOpen: true },
      { settingsOpen: true },
    ])('does not roll when input is blocked by %o', blocked => {
      store.setState(blocked);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();
      expect(applyAction).not.toHaveBeenCalled();
      expect(renderer.battle.play).not.toHaveBeenCalled();
      expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 2 });
    });

    it.each([{ phase: 'gameOver' }, { currentPlayerIndex: 1 }])(
      'does not roll or inspect the group on a non-playable board %o',
      changes => {
        store.setState({ gameState: { ...store.getState().gameState, ...changes } });
        controller.confirmAttack();
        expect(controller.toggleLargestGroup()).toBe(false);
        expect(applyAction).not.toHaveBeenCalled();
      }
    );

    it('invalidates a stale preview on reselect even if the move is legal on another board', () => {
      store.setState({ gameState: makeGameState() });
      controller.handleTerritoryClick(2);
      expect(applyAction).not.toHaveBeenCalled();
      expect(store.getState()).toMatchObject({
        awaitingInput: 'selectFrom',
        selectedFrom: null,
        selectedTo: null,
        attackPreview: null,
      });
    });

    it('rechecks legality when rolling and returns to picking a source on rejection', () => {
      override(getValidMoves, () => []);
      controller.confirmAttack();
      expect(applyAction).not.toHaveBeenCalled();
      expect(store.getState()).toMatchObject({
        awaitingInput: 'selectFrom',
        attackPreview: null,
        candidateAreas: [],
        noValidMoves: true,
      });
    });

    it('reselecting the source clears the target without spending the attack', () => {
      controller.handleTerritoryClick(1);
      controller.confirmAttack();
      expect(applyAction).not.toHaveBeenCalled();
      expect(store.getState()).toMatchObject({
        awaitingInput: 'selectTo',
        selectedFrom: 1,
        selectedTo: null,
        attackPreview: null,
        candidateAreas: [2],
      });
      expect(renderer.hexGrid.setHighlight).toHaveBeenLastCalledWith('from', 1);
    });

    it('keeps the preview and confirmation available without board hints', async () => {
      controller.cancelSelection();
      store.setState({ preferences: { boardHints: 'off' } });
      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      expect(store.getState().candidateAreas).toBeNull();
      expect(renderer.hexGrid.candidatesUp).toBe(false);
      expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 2 });
      await controller.confirmAttack();
      expect(applyAction).toHaveBeenCalledTimes(1);
      expect(store.getState().candidateAreas).toBeNull();
    });

    it('clears a visible preview and its outlines when the turn ends without a roll', () => {
      renderer.hexGrid.setFocusHighlight(2);
      store.setState({ focusedAreaId: 2 });
      renderer.hexGrid.clearSelectionHighlights.mockClear();
      controller.endHumanTurn();
      controller.confirmAttack();
      expect(applyAction).toHaveBeenCalledTimes(1);
      expect(applyAction).toHaveBeenCalledWith(expect.anything(), { type: 'END_TURN' });
      expect(store.getState()).toMatchObject({
        attackPreview: null,
        selectedFrom: null,
        selectedTo: null,
        candidateAreas: null,
        focusedAreaId: 2,
      });
      expect(renderer.hexGrid.clearSelectionHighlights).toHaveBeenCalledTimes(1);
      expect(renderer.hexGrid.focusUp).toBe(true);
      expect(renderer.battle.play).not.toHaveBeenCalled();
    });

    it('suspends the preview during group inspection, restoring the exact selection and hints', () => {
      const preview = store.getState().attackPreview;
      store.setState({ focusedAreaId: 2 });
      renderer.hexGrid.setFocusHighlight(2);
      renderer.hexGrid.setHighlight.mockClear();
      renderer.hexGrid.clearSelectionHighlights.mockClear();
      expect(controller.toggleLargestGroup()).toBe(true);
      expect(store.getState()).toMatchObject({
        supplyGroup: { ids: [1, 3], links: [[1, 3]] },
        candidateAreas: null,
      });
      expect(renderer.hexGrid.clearSelectionHighlights).toHaveBeenCalled();
      expect(renderer.hexGrid.candidatesUp).toBe(false);
      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();
      expect(applyAction).not.toHaveBeenCalled();
      expect(renderer.hexGrid.setHighlight).not.toHaveBeenCalled();

      expect(controller.cancelSelection()).toBe(true);
      expect(store.getState().supplyGroup).toBeNull();
      expect(store.getState().attackPreview).toBe(preview);
      expect(renderer.hexGrid.setHighlight.mock.calls).toEqual([
        ['from', 1],
        ['to', 2],
      ]);
      expect(renderer.hexGrid.setCandidateHighlights).toHaveBeenLastCalledWith([2], 'target');
      expect(renderer.hexGrid.focusUp).toBe(true);
      expect(store.getState().focusedAreaId).toBe(2);

      expect(controller.cancelSelection()).toBe(true);
      expect(store.getState().attackPreview).toBeNull();
      expect(controller.cancelSelection()).toBe(false);
    });

    it('water closes the group, then drops the attack, and the group can open without a source', () => {
      controller.toggleLargestGroup();
      controller.handleTerritoryClick(0);
      expect(store.getState().supplyGroup).toBeNull();
      expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 2 });
      controller.handleTerritoryClick(0);
      controller.confirmAttack();
      expect(applyAction).not.toHaveBeenCalled();
      expect(store.getState()).toMatchObject({
        selectedFrom: null,
        selectedTo: null,
        attackPreview: null,
      });
      expect(controller.toggleLargestGroup()).toBe(true);
      expect(store.getState().supplyGroup.ids).toEqual([1, 3]);
      expect(controller.toggleLargestGroup()).toBe(true);
      expect(store.getState()).toMatchObject({ supplyGroup: null, candidateAreas: [1] });
    });

    it.each(['endHumanTurn', 'goToTitle', 'startSpectate', 'startNewGame'])(
      'discards the group and the underlying attack on %s',
      async action => {
        controller.toggleLargestGroup();
        if (action === 'startNewGame') {
          await controller.startNewGame({ playerCount: 2, spectator: false });
        } else {
          await controller[action]();
        }
        expect(store.getState()).toMatchObject({
          selectedFrom: null,
          selectedTo: null,
          attackPreview: null,
          supplyGroup: null,
          awaitingInput: null,
        });
        controller.confirmAttack();
        expect(controller.toggleLargestGroup()).toBe(false);
        expect(applyAction).not.toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ type: 'ATTACK' })
        );
      }
    );
  });

  /*
   * -----------------------------------------------------------------------
   * cancelSelection (#211 follow-up 16)
   * -----------------------------------------------------------------------
   *
   * The one owner of "drop the half-made attack": Escape asks for it from
   * KeyboardController and a water click asks for it above, so the three steps
   * and their order are pinned in one place for both. The order pins moved down
   * from
   * KeyboardController.test.js with the code.
   */
  describe('cancelSelection', () => {
    beforeEach(async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
    });

    it('returns to selectFrom with the board back on offering sources', () => {
      controller.handleTerritoryClick(1);
      expect(store.getState().awaitingInput).toBe('selectTo'); // a real selection to cancel
      renderer.hexGrid.clearSelectionHighlights.mockClear();
      renderer.hexGrid.setCandidateHighlights.mockClear();
      controller.handleTerritoryClick(2);
      expect(store.getState().attackPreview).toMatchObject({ from: 1, to: 2 });

      expect(controller.cancelSelection()).toBe(true);

      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(store.getState().selectedFrom).toBeNull();
      expect(store.getState().selectedTo).toBeNull();
      expect(renderer.hexGrid.clearSelectionHighlights).toHaveBeenCalled();
      /*
       * The store is back on selectFrom BEFORE the hints are recomputed:
       * against a stale 'selectTo' this would have repainted the old source's
       * reachable enemies ([2], 'target') as if they were the attack
       * candidates, and no "was it called" assertion could tell the two apart.
       */
      expect(renderer.hexGrid.setCandidateHighlights).toHaveBeenCalledWith([1], 'attacker');
      expect(store.getState().candidateAreas).toEqual([1]);
      /*
       * ...and the clear came first. Refreshing first and clearing second wipes
       * the hints it just painted, which the call log alone cannot see — the
       * one-field model can.
       */
      expect(renderer.hexGrid.candidatesUp).toBe(true);
    });

    it('reports that there was nothing to cancel from selectFrom', () => {
      renderer.hexGrid.clearSelectionHighlights.mockClear();
      renderer.hexGrid.setCandidateHighlights.mockClear();

      expect(controller.cancelSelection()).toBe(false);

      // False is what leaves Escape unclaimed for QuitConfirm (#181), and the
      // board is untouched: no clear, no repaint.
      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
      expect(renderer.hexGrid.setCandidateHighlights).not.toHaveBeenCalled();
    });

    /*
     * The focus ring is the keyboard's cursor and cancelling a selection is not
     * a focus event, so the mid-game clear has to be the one that leaves that
     * layer alone (#211 item 3).
     */
    it('leaves the keyboard focus ring alone', () => {
      controller.handleTerritoryClick(1);
      store.setState({ focusedAreaId: 3 });
      renderer.hexGrid.setFocusHighlight(3);
      renderer.hexGrid.setFocusHighlight.mockClear();
      renderer.hexGrid.clearFocusHighlight.mockClear();
      renderer.hexGrid.clearHighlights.mockClear();

      controller.cancelSelection();

      expect(store.getState().focusedAreaId).toBe(3);
      expect(renderer.hexGrid.focusUp).toBe(true);
      expect(renderer.hexGrid.clearHighlights).not.toHaveBeenCalled();
      expect(renderer.hexGrid.clearFocusHighlight).not.toHaveBeenCalled();
      // Up because it never came down, not because it was put back.
      expect(renderer.hexGrid.setFocusHighlight).not.toHaveBeenCalled();
    });
  });

  /*
   * -----------------------------------------------------------------------
   * Battle result seats (#211 item 10)
   * -----------------------------------------------------------------------
   *
   * The engine's BattleResult is { attackerRoll, defenderRoll, success } — no
   * seats. The live region needs them to say whose attack it was and whose
   * territory was under it, and it cannot recover the defender's from the board
   * it is handed: a won attack has already flipped the target's owner to the
   * attacker by the time the store write lands. So the controller records both
   * seats from the board the attack was ROLLED on, at both attack sites.
   */
  describe('battle result seats', () => {
    /** The store's battleResult as it stands while the dice are rolling. */
    function captureRollingResult() {
      const seen = { value: undefined };
      renderer.battle.play.mockImplementation(async () => {
        seen.value = store.getState().battleResult;
      });
      return seen;
    }

    /*
     * Both tests attack across a pair the OTHER one cannot produce, and the
     * fixture's default pair (0, 1) is the answer to neither of them: a literal
     * `attacker: 0, defender: 1` at either write fails the test that drives it
     * instead of sailing through. The mock's ATTACK hands the target to the
     * attacker, so a read of the post-attack board comes out wrong too.
     */
    it('records the attacking and defending seats of a human attack', async () => {
      const { getValidMoves } = await import('../../src/engine/index.js');
      const seen = captureRollingResult();
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      // A third seat, with a territory of its own next door to the human's area 1.
      const gs = store.getState().gameState;
      store.setState({
        aiSpeed: 4,
        preferences: { animationSpeed: 2, reducedMotion: 'on' },
        gameState: {
          ...gs,
          turnOrder: [0, 1, 2],
          areas: [
            gs.areas[0],
            { ...gs.areas[1], neighborAreaIds: [2, 3, 4] },
            gs.areas[2],
            gs.areas[3],
            { size: 1, owner: 2, dice: 2, neighborAreaIds: [1] },
          ],
          players: [...gs.players, { id: 2, alive: true, territoryCount: 1 }],
        },
      });
      override(getValidMoves, () => [{ from: 1, to: 4, attackerDice: 3, defenderDice: 2 }]);

      controller.handleTerritoryClick(1); // the human's area 1...
      controller.handleTerritoryClick(4); // preview
      await controller.confirmAttack();
      await vi.runAllTimersAsync();

      expect(seen.value).toMatchObject({ attacker: 0, defender: 2, success: true });
      expect(renderer.battle.play).toHaveBeenCalledWith(expect.any(Object), 0, 2, {
        speed: 2,
        reducedMotion: true,
      });
    });

    it('records them for an AI attack too', async () => {
      const { runAI } = await import('../../src/engine/AIAdapter.js');
      const { getValidMoves } = await import('../../src/engine/index.js');
      let played = false;
      override(runAI, () => {
        if (played) return null;
        played = true;
        return { from: 2, to: 1 };
      });
      /*
       * The bot's own direction: seat 1's area 2 onto the human's area 1. The AI
       * loop checks every move against this list before applying it, so the list
       * has to offer that move and not the human's.
       */
      override(getValidMoves, () => [{ from: 2, to: 1, attackerDice: 2, defenderDice: 3 }]);
      const seen = captureRollingResult();

      await controller.startNewGame({ playerCount: 2, spectator: false });
      store.setState({ aiSpeed: 4, preferences: { animationSpeed: 2, reducedMotion: 'on' } });
      controller.acceptMap();
      controller.endHumanTurn(); // hands over to player 1, which attacks 2 -> 1
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(renderer.battle.play).toHaveBeenCalled(); // the attack really animated
      expect(seen.value).toMatchObject({ attacker: 1, defender: 0, success: true });
      expect(renderer.battle.play).toHaveBeenCalledWith(expect.any(Object), 1, 0, {
        speed: 8,
        reducedMotion: true,
      });
    });
  });

  /*
   * -----------------------------------------------------------------------
   * executeAttack race condition (C1)
   * -----------------------------------------------------------------------
   */

  describe('executeAttack race condition (C1)', () => {
    it('sets awaitingInput to null immediately on attack', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      controller.handleTerritoryClick(1); // select from
      expect(store.getState().awaitingInput).toBe('selectTo');

      controller.handleTerritoryClick(2); // preview
      controller.confirmAttack();

      // awaitingInput should be null immediately (before animation completes)
      expect(store.getState().awaitingInput).toBeNull();

      // Let animation and async effects finish
      await vi.runAllTimersAsync();
      await flushPromises();

      // After animation, it should be back to selectFrom
      expect(store.getState().awaitingInput).toBe('selectFrom');
    });

    it('blocks clicks and repeated confirmation during animation', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      controller.handleTerritoryClick(1); // select from
      controller.handleTerritoryClick(2); // preview
      controller.confirmAttack();

      applyAction.mockClear();

      // Second click while animation is playing — should be blocked
      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();

      expect(applyAction).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'ATTACK' })
      );

      await vi.runAllTimersAsync();
    });
  });

  /*
   * -----------------------------------------------------------------------
   * endHumanTurn
   * -----------------------------------------------------------------------
   */

  describe('endHumanTurn', () => {
    it('ends turn when awaitingInput is set', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      expect(store.getState().awaitingInput).toBe('selectFrom');

      controller.endHumanTurn();

      expect(applyAction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'END_TURN' })
      );
      expect(store.getState().awaitingInput).toBeNull();
    });

    it('no-ops when awaitingInput is null', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      // Don't call acceptMap, so awaitingInput stays null
      applyAction.mockClear();

      controller.endHumanTurn();

      expect(applyAction).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'END_TURN' })
      );
    });
  });

  /*
   * -----------------------------------------------------------------------
   * loadAIFunctions fallback (C3)
   * -----------------------------------------------------------------------
   */

  describe('AI load fallback (C3)', () => {
    it('falls back to ai_default when primary AI fails', async () => {
      const { getAIImplementation } = await import('../../src/ai/aiConfig.js');

      // First call fails, second (fallback) succeeds
      getAIImplementation
        .mockRejectedValueOnce(new Error('Module load failed'))
        .mockResolvedValueOnce(vi.fn(() => 0)); // fallback AI

      // Should not throw — falls back gracefully
      await controller.startNewGame({ playerCount: 2, spectator: false });
      expect(store.getState().screen).toBe('mapPreview');
    });

    it('resets to title when both primary and fallback AI fail', async () => {
      const { getAIImplementation } = await import('../../src/ai/aiConfig.js');

      // Both calls fail
      getAIImplementation
        .mockResolvedValueOnce(vi.fn(() => 0)) // player 0 (human, null — won't call)
        .mockRejectedValueOnce(new Error('Primary failed'))
        .mockRejectedValueOnce(new Error('Fallback failed'));

      // With spectator mode to force all players to load AI
      await controller.startNewGame({ playerCount: 2, spectator: true });
      expect(store.getState().screen).toBe('title');
    });
  });

  /*
   * -----------------------------------------------------------------------
   * executeAttack error handling
   * -----------------------------------------------------------------------
   */

  describe('executeAttack error handling', () => {
    /*
     * A non-empty move list, so the board hints have something real to be
     * re-armed with once the attack is rejected.
     */
    beforeEach(async () => {
      const { getValidMoves } = await import('../../src/engine/index.js');
      override(getValidMoves, () => [
        { from: 1, to: 2 },
        { from: 1, to: 3 },
      ]);
    });

    it('resets selection on applyAction failure', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      applyAction.mockImplementationOnce(() => {
        throw new Error('Invalid attack');
      });

      controller.handleTerritoryClick(1); // select from
      controller.handleTerritoryClick(2); // preview
      controller.confirmAttack();

      await vi.runAllTimersAsync();

      expect(store.getState().selectedFrom).toBeNull();
      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(renderer.hexGrid.clearSelectionHighlights).toHaveBeenCalled();
      /*
       * ...and the board is handed back playable. The failure path clears every
       * highlight, so the offer has to be repainted after that — a rejected
       * attack must not leave the player staring at an unmarked board for the
       * rest of the turn.
       */
      expect(store.getState().candidateAreas).toEqual([1]);
      expect(renderer.hexGrid.candidatesUp).toBe(true);
    });
  });

  /*
   * -----------------------------------------------------------------------
   * AI turn: invalidCount reset (C1 fix)
   * -----------------------------------------------------------------------
   */

  describe('AI turn invalidCount reset', () => {
    it('resets invalid count after a valid move so AI is not force-stopped', async () => {
      const { applyAction, getValidMoves } = await import('../../src/engine/index.js');
      const { runAI } = await import('../../src/engine/AIAdapter.js');

      /*
       * Configure AI to return: invalid, invalid, valid, invalid, invalid, valid, null.
       * Without the reset fix, the AI would stop after 3 total invalids (moves 1,2,4).
       * With the fix, count resets after each valid move.
       */
      let moveCount = 0;
      override(runAI, () => {
        moveCount++;
        if (moveCount <= 2) return { from: 99, to: 99 }; // invalid
        if (moveCount === 3) return { from: 1, to: 2 }; // valid — resets counter
        if (moveCount <= 5) return { from: 99, to: 99 }; // invalid again
        if (moveCount === 6) return { from: 1, to: 2 }; // valid
        return null; // end turn
      });

      override(getValidMoves, () => [{ from: 1, to: 2 }]);

      /*
       * applyAction: ATTACK succeeds, first END_TURN advances player,
       * second END_TURN (AI's) triggers game over to stop the loop.
       */
      let endTurnCount = 0;
      override(applyAction, (state, action) => {
        if (action.type === 'ATTACK') {
          return {
            ...state,
            history: [
              ...state.history,
              {
                type: 'ATTACK',
                from: action.from,
                to: action.to,
                result: {
                  success: true,
                  attackerRoll: { values: [6], total: 6 },
                  defenderRoll: { values: [1], total: 1 },
                },
              },
            ],
          };
        }
        endTurnCount++;
        if (endTurnCount === 1) {
          // First END_TURN (human) → advance to player 1 (AI)
          return {
            ...state,
            currentPlayerIndex: 1,
            history: [...state.history, { type: 'END_TURN' }],
          };
        }
        // Subsequent END_TURN → game over to stop the loop
        return { ...state, phase: 'gameOver', winner: 0 };
      });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      /*
       * End human turn, which triggers AI turn for player 1.
       * endTurn is async; the chain is:
       * endTurn → setTimeout(startTurn) → runAITurn → endTurn → gameOver
       * Flush multiple rounds of timers + microtasks.
       */
      controller.endHumanTurn();
      for (let i = 0; i < 5; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }

      /*
       * With the fix, AI should have made 2 valid ATTACK moves (moves 3 and 6).
       * Without the fix, it would stop after move 4 (3 total invalids) and make only 1 attack.
       */
      const attackCalls = applyAction.mock.calls.filter(([, action]) => action.type === 'ATTACK');
      expect(attackCalls.length).toBe(2);
    });
  });

  /*
   * -----------------------------------------------------------------------
   * Game over transitions
   * -----------------------------------------------------------------------
   */

  describe('game over transitions', () => {
    it('transitions to gameOver screen when human attack wins the game', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      // Make applyAction return game-over state on ATTACK
      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'ATTACK') {
          return {
            ...state,
            phase: 'gameOver',
            winner: 0,
            history: [
              ...state.history,
              {
                type: 'ATTACK',
                from: action.from,
                to: action.to,
                result: {
                  success: true,
                  attackerRoll: { values: [6], total: 6 },
                  defenderRoll: { values: [1], total: 1 },
                },
              },
            ],
          };
        }
        return state;
      });

      controller.handleTerritoryClick(1); // select from
      controller.handleTerritoryClick(2); // preview
      controller.confirmAttack();

      /*
       * The confirmed attack finishes asynchronously.
       * Flush multiple rounds: timers and microtasks interleave.
       */
      for (let i = 0; i < 3; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }

      expect(store.getState().screen).toBe('gameOver');
      expect(soundManager.play).toHaveBeenCalledWith('over');
    });

    it('labels the replay seats with the same names the game showed', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({
        playerCount: 3,
        spectator: false,
        aiAssignments: [null, 'ai_conqueror', 'ai_blitz'],
      });
      controller.acceptMap();

      // END_TURN ends the game; `config` lets buildGameReplay run.
      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          return { ...state, phase: 'gameOver', winner: 1, config: { playerCount: 3 } };
        }
        return state;
      });

      await controller.endHumanTurn();

      expect(store.getState().screen).toBe('gameOver');
      // ReplayViewer's header line joins these ("You vs Conqueror vs Blitz · … · Winner: …").
      expect(store.getState().currentReplay.metadata.bots).toEqual(['You', 'Conqueror', 'Blitz']);
    });

    it('labels replay seats by number when no lineup is recorded (never a dropped replay)', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      // A store whose lineup was never recorded — the helper's fallback, not a throw
      // inside buildGameReplay's try (which would silently cost the player the replay).
      store.setState({ playerNames: [] });

      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          return { ...state, phase: 'gameOver', winner: 1, config: { playerCount: 2 } };
        }
        return state;
      });

      await controller.endHumanTurn();

      expect(store.getState().currentReplay.metadata.bots).toEqual(['Player 1', 'Player 2']);
    });

    /*
     * The replay is rebuilt by re-running the actions through createGame, so a
     * handicap missing from its config would replay the game with different
     * dice — the failure mode dicePerArea already has a pin for. The mocked
     * engine doesn't copy config onto the state, so these mirror what the
     * controller handed createGame and check it survives the replay whitelist.
     */
    it("records the game's luck handicap in the replay (#179)", async () => {
      const { createGame, applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({
        playerCount: 2,
        spectator: false,
        difficulty: 'custom',
        luck: 2,
      });
      controller.acceptMap();
      const engineConfig = createGame.mock.calls.at(-1)[0];

      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          return { ...state, phase: 'gameOver', winner: 0, config: engineConfig };
        }
        return state;
      });

      await controller.endHumanTurn();

      expect(engineConfig.handicap).toEqual({ playerId: 0, level: 2 });
      expect(store.getState().currentReplay.config.handicap).toEqual({ playerId: 0, level: 2 });
    });

    it('records a null handicap for an ordinary (Normal) game (#179)', async () => {
      const { createGame, applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      const engineConfig = createGame.mock.calls.at(-1)[0];

      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          return { ...state, phase: 'gameOver', winner: 0, config: engineConfig };
        }
        return state;
      });

      await controller.endHumanTurn();

      expect(store.getState().currentReplay.config.handicap).toBeNull();
    });

    it('transitions to gameOver screen when endTurn results in game over', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      // Make END_TURN return game-over
      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          return { ...state, phase: 'gameOver', winner: 1 };
        }
        return state;
      });

      await controller.endHumanTurn();

      expect(store.getState().screen).toBe('gameOver');
      expect(soundManager.play).toHaveBeenCalledWith('over');
    });
  });

  /*
   * -----------------------------------------------------------------------
   * turn-cap draw (browser stalemate guard)
   *
   * The engine only ends a game on total conquest, so a stalled AI-vs-AI board would
   * loop forever in the browser. endTurn caps the game at MAX_GAME_TURNS completed
   * player-turns (state.turnsTaken) and ends it as a draw (winner null).
   * -----------------------------------------------------------------------
   */

  describe('turn-cap draw', () => {
    it('ends the game as a draw when END_TURN reaches the turn cap with no winner', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      // END_TURN pushes turnsTaken to the cap with no winner, game still 'playing'. The
      // `config` lets buildGameReplay run so we can assert the draw is still reviewable.
      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          return {
            ...state,
            phase: 'playing',
            winner: null,
            turnsTaken: MAX_GAME_TURNS,
            config: { playerCount: 2 },
          };
        }
        return state;
      });

      await controller.endHumanTurn();

      expect(store.getState().screen).toBe('gameOver');
      expect(store.getState().gameOverReason).toBe('turnLimit');
      expect(store.getState().gameState.winner).toBeNull();
      expect(soundManager.play).toHaveBeenCalledWith('over');
      // A turn-cap draw still builds a reviewable replay (HISTORY button works). This is the
      // `|| drawReason` branch in triggerGameOver — without it, currentReplay would be null.
      expect(store.getState().currentReplay).toBeTruthy();
    });

    it('does not cap a game still under the turn budget', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      // One below the cap → the game must keep running, not jump to gameOver.
      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          return { ...state, phase: 'playing', winner: null, turnsTaken: MAX_GAME_TURNS - 1 };
        }
        return state;
      });

      await controller.endHumanTurn();

      expect(store.getState().screen).not.toBe('gameOver');
      expect(store.getState().gameOverReason ?? null).toBeNull();
    });

    it('caps an AI-vs-AI (spectator) game via the AI turn loop, not just endHumanTurn', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      // Spectator: no human, so the ONLY route to endTurn is runAITurn → endTurn — the
      // path that actually hangs. This proves the cap stops that loop (the real stall),
      // not merely the human END TURN button.
      await controller.startNewGame({ playerCount: 2, spectator: true });

      /*
       * Arm the mock BEFORE acceptMap: acceptMap kicks off the AI turn synchronously
       * (mocked runAI returns null → the AI immediately ends its turn), so the first
       * applyAction(END_TURN) is the AI's. It pushes turnsTaken to the cap with no winner.
       */
      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          return { ...state, phase: 'playing', winner: null, turnsTaken: MAX_GAME_TURNS };
        }
        return state;
      });

      controller.acceptMap();
      // Settle the async AI chain; the cap must END the game, not reschedule another turn.
      for (let i = 0; i < 5; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }

      expect(store.getState().screen).toBe('gameOver');
      expect(store.getState().gameOverReason).toBe('turnLimit');
      expect(store.getState().gameState.winner).toBeNull();
    });
  });

  /*
   * -----------------------------------------------------------------------
   * endTurn error handling (I2 fix)
   * -----------------------------------------------------------------------
   */

  /*
   * -----------------------------------------------------------------------
   * Reinforcing seat (#252)
   * -----------------------------------------------------------------------
   *
   * endTurn publishes the next turn's state before the reinforcement dice land,
   * so the current seat has already moved on. `reinforcingPlayer` names the
   * seat whose dice they are, from that write until the next turn opens, and
   * nothing may leave it behind.
   */

  describe('reinforcing seat (#252)', () => {
    let land;

    beforeEach(async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      const base = applyAction.getMockImplementation();
      // Every END_TURN adds a die to area 1, so there is always something to animate.
      override(applyAction, (state, action) => {
        const next = base(state, action);
        if (action.type !== 'END_TURN') return next;
        const areas = [...next.areas];
        areas[1] = { ...areas[1], dice: areas[1].dice + 1 };
        return { ...next, areas };
      });
      land = [];
      renderer.animateReinforcements.mockImplementation(
        () => new Promise(resolve => land.push(resolve))
      );
      store.setState({ preferences: { reducedMotion: 'off', animationSpeed: 1 } });
    });

    async function humanEndsTurn(config = { playerCount: 2, spectator: false }) {
      await controller.startNewGame(config);
      controller.acceptMap();
      controller.endHumanTurn();
      await flushPromises();
    }

    it('starts null', () => {
      expect(store.getState().reinforcingPlayer).toBeNull();
    });

    it('names the ending seat until the next turn opens, for the human and for a bot', async () => {
      await humanEndsTurn();
      // The turn has already passed to seat 1, but the dice landing are seat 0's.
      expect(renderer.animateReinforcements).toHaveBeenCalledTimes(1);
      expect(store.getState().gameState.currentPlayerIndex).toBe(1);
      expect(store.getState().reinforcingPlayer).toBe(0);

      // Still set through the gap before the next turn, so the HUD has no third line.
      land[0]();
      await vi.advanceTimersByTimeAsync(99);
      expect(store.getState().reinforcingPlayer).toBe(0);

      // Seat 1's bot passes at once; now its dice are landing, on the human's seat.
      await vi.advanceTimersByTimeAsync(1);
      await flushPromises();
      expect(renderer.animateReinforcements).toHaveBeenCalledTimes(2);
      expect(store.getState().gameState.currentPlayerIndex).toBe(0);
      expect(store.getState().awaitingInput).toBeNull();
      expect(store.getState().reinforcingPlayer).toBe(1);

      land[1]();
      await vi.advanceTimersByTimeAsync(100);
      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(store.getState().reinforcingPlayer).toBeNull();
    });

    it('is published in the same write as the next turn, not as a step of its own', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      const writes = [];
      const unsubscribe = store.subscribe(state => writes.push(state));
      controller.endHumanTurn();
      unsubscribe();
      const first = writes.findIndex(state => state.reinforcingPlayer === 0);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(writes[first].gameState.currentPlayerIndex).toBe(1);
      expect(writes.slice(0, first).every(state => state.gameState.currentPlayerIndex === 0)).toBe(
        true
      );
    });

    it('covers the instant update under reduced motion, then clears', async () => {
      store.setState({ preferences: { reducedMotion: 'on', animationSpeed: 1 } });
      await humanEndsTurn();
      expect(renderer.animateReinforcements).not.toHaveBeenCalled();
      expect(store.getState().reinforcingPlayer).toBe(0);
      await vi.advanceTimersByTimeAsync(100);
      // Seat 1's bot ended its turn in turn; the human's is open again.
      await vi.advanceTimersByTimeAsync(100);
      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(store.getState().reinforcingPlayer).toBeNull();
    });

    it('clears when a failed animation lets the next turn open', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        renderer.animateReinforcements.mockImplementationOnce(() =>
          Promise.reject(new Error('boom'))
        );
        await humanEndsTurn();
        expect(store.getState().reinforcingPlayer).toBe(0);
        await vi.advanceTimersByTimeAsync(100);
        await flushPromises();
        // Seat 1 is reinforcing now; seat 0's line is gone.
        expect(store.getState().reinforcingPlayer).toBe(1);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('is never set by the engine-failure bounce, and that bounce clears a stale one', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      store.setState({ reinforcingPlayer: 1 });
      applyAction.mockImplementationOnce(() => {
        throw new Error('State corrupted');
      });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        controller.endHumanTurn();
        await vi.runAllTimersAsync();
      } finally {
        errorSpy.mockRestore();
      }
      expect(store.getState().screen).toBe('title');
      expect(store.getState().reinforcingPlayer).toBeNull();
    });

    it('clears when the reinforcement ends the game', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      const base = applyAction.getMockImplementation();
      override(applyAction, (state, action) => {
        const next = base(state, action);
        return action.type === 'END_TURN' ? { ...next, phase: 'gameOver', winner: 0 } : next;
      });
      await humanEndsTurn();
      expect(store.getState().reinforcingPlayer).toBe(0);
      land[0]();
      await vi.runAllTimersAsync();
      expect(store.getState().screen).toBe('gameOver');
      expect(store.getState().reinforcingPlayer).toBeNull();
    });

    it.each([
      ['quit', c => c.goToTitle()],
      ['replay', c => c.goToReplay({ metadata: {} })],
      ['arena', c => c.goToArena()],
      ['tournament', c => c.goToTournament()],
      ['online leaderboard', c => c.goToOnlineLeaderboard()],
    ])('clears when the player leaves mid-animation (%s)', async (_, leave) => {
      await humanEndsTurn();
      expect(store.getState().reinforcingPlayer).toBe(0);
      leave(controller);
      expect(store.getState().reinforcingPlayer).toBeNull();
      // The abandoned animation finishing later writes nothing.
      land[0]();
      await vi.runAllTimersAsync();
      expect(store.getState().reinforcingPlayer).toBeNull();
    });

    it('clears when spectating takes over the seat', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      store.setState({ screen: 'gameOver', reinforcingPlayer: 1 });
      const writes = [];
      const unsubscribe = store.subscribe(state => writes.push(state));
      await controller.startSpectate();
      unsubscribe();
      // The write that reopens the board drops the stale seat before any turn starts.
      const reopen = writes.find(state => state.screen === 'playing');
      expect(reopen.humanPlayerIndex).toBeNull();
      expect(reopen.reinforcingPlayer).toBeNull();
      // Seat 0's new bot passes at once, so its own reinforcement is what shows next.
      expect(store.getState().reinforcingPlayer).toBe(0);
    });

    it('an abandoned game’s late animation neither clears nor sets the new game’s', async () => {
      await humanEndsTurn();
      expect(store.getState().reinforcingPlayer).toBe(0);

      // A new game starts while the old reinforcement is still landing.
      await controller.startNewGame({ playerCount: 2, spectator: false });
      expect(store.getState().reinforcingPlayer).toBeNull();
      controller.acceptMap();
      controller.endHumanTurn();
      await flushPromises();
      expect(land).toHaveLength(2);
      const current = store.getState().gameState;
      expect(store.getState().reinforcingPlayer).toBe(0);

      // The old animation lands: the new game's field and board are untouched,
      // and no extra turn is scheduled.
      land[0]();
      await vi.advanceTimersByTimeAsync(150);
      expect(store.getState().reinforcingPlayer).toBe(0);
      expect(store.getState().gameState).toBe(current);
      expect(renderer.animateReinforcements).toHaveBeenCalledTimes(2);

      // And the new game's own landing still clears it as normal.
      land[1]();
      await vi.advanceTimersByTimeAsync(100);
      await flushPromises();
      expect(store.getState().reinforcingPlayer).toBe(1);
    });
  });

  describe('endTurn error handling', () => {
    it('sets error in store and navigates to title when applyAction throws', async () => {
      const { applyAction } = await import('../../src/engine/index.js');

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      // E is a route into this catch, so a keyboard player reaches it with the
      // ring up: set both halves of the mirror as the focusin listener would.
      store.setState({ focusedAreaId: 1 });
      renderer.hexGrid.setFocusHighlight(1);

      applyAction.mockImplementationOnce(() => {
        throw new Error('State corrupted');
      });

      controller.endHumanTurn();
      await vi.runAllTimersAsync();

      const state = store.getState();
      expect(state.screen).toBe('title');
      expect(state.error).toBeTruthy();
      expect(state.gameState).toBeNull();
      /*
       * The board hints have to come down with the game. Leaving them set means
       * the title screen is published as still offering moves in a game that no
       * longer exists — and the store's gameState is null, so nothing can
       * recompute them into truth.
       */
      expect(state.candidateAreas).toBeNull();
      /*
       * The playing screen is gone, so BoardFocus's buttons are gone with it —
       * an unmount seam like goToTitle, and paired the same way: the store id
       * nulled and the ring taken down together (#211 item 3). Left set, the
       * ring would sit on the attract board behind the title screen with
       * nothing able to move it.
       */
      expect(state.focusedAreaId).toBeNull();
      expect(renderer.hexGrid.focusUp).toBe(false);
      // The sixth route to the title, and the one the lineup rule's first
      // draft left out (#211 item-3 addendum): the abandoned game's names must
      // not survive onto a title screen that names no game.
      expect(state.playerNames).toEqual([]);
    });
  });

  /*
   * -----------------------------------------------------------------------
   * A turn that throws after the roll (#245)
   * -----------------------------------------------------------------------
   */

  describe('turn failure recovery (#245)', () => {
    const RENDER_ERROR = new Error('torn sprite');
    let errorSpy;
    let rejections;
    const onRejection = err => rejections.push(err);

    /*
     * The callers (Roll dice, the board, startTurn) all drop the promise, so a
     * rejection that escapes the controller is only visible to Node. Listening
     * here also stops Vitest failing the whole run on it before the assertion
     * below can name the test.
     */
    beforeEach(() => {
      rejections = [];
      process.on('unhandledRejection', onRejection);
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      process.off('unhandledRejection', onRejection);
      errorSpy.mockRestore();
    });

    /** Run every timer, then give Node a real tick to report any unhandled rejection. */
    async function settle() {
      for (let i = 0; i < 3; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }
      vi.useRealTimers();
      await new Promise(resolve => setTimeout(resolve, 0));
      vi.useFakeTimers();
    }

    /** The same landing as endTurn's engine-error bounce, plus the battle state. */
    function expectBouncedToTitle(step) {
      const state = store.getState();
      expect(state.screen).toBe('title');
      expect(state.error).toMatch(/Returning to title/);
      expect(state.gameState).toBeNull();
      expect(state.animationPhase).toBe('idle');
      expect(state.battleResult).toBeNull();
      expect(state.awaitingInput).toBeNull();
      expect(state.selectedFrom).toBeNull();
      expect(state.selectedTo).toBeNull();
      expect(state.attackPreview).toBeNull();
      expect(state.supplyGroup).toBeNull();
      expect(state.candidateAreas).toBeNull();
      expect(state.focusedAreaId).toBeNull();
      expect(state.playerNames).toEqual([]);
      expect(renderer.hexGrid.clearHighlights).toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining(`${step} failed, returning to title`),
        RENDER_ERROR
      );
      expect(rejections).toEqual([]);
    }

    async function startHumanAttack() {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.handleTerritoryClick(1); // select from
      controller.handleTerritoryClick(2); // preview
    }

    it('bounces to the title when the battle animation rejects during a human attack', async () => {
      renderer.battle.play.mockRejectedValue(RENDER_ERROR);
      await startHumanAttack();

      controller.confirmAttack(); // Roll dice drops the promise
      await settle();

      expectBouncedToTitle('Attack');
    });

    it('bounces to the title when the battle animation throws on a reselect roll', async () => {
      // A synchronous throw, through the board's own path (canvasPointer, BoardFocus).
      renderer.battle.play.mockImplementation(() => {
        throw RENDER_ERROR;
      });
      await startHumanAttack();

      controller.handleTerritoryClick(2); // reselecting the target rolls
      await settle();

      expectBouncedToTitle('Attack');
    });

    it('bounces to the title when the board update throws after a human roll', async () => {
      await startHumanAttack();
      renderer.update.mockImplementation(() => {
        throw RENDER_ERROR;
      });

      controller.confirmAttack();
      await settle();

      expectBouncedToTitle('Attack');
      expect(soundManager.play).not.toHaveBeenCalledWith('success');
    });

    it.each([
      ['the battle animation rejects', () => renderer.battle.play.mockRejectedValue(RENDER_ERROR)],
      [
        'the board update throws',
        () =>
          renderer.update.mockImplementation(() => {
            throw RENDER_ERROR;
          }),
      ],
    ])('bounces to the title when %s during an AI attack', async (_label, breakRenderer) => {
      const { runAI } = await import('../../src/engine/AIAdapter.js');
      override(runAI, () => ({ from: 1, to: 2 }));
      breakRenderer();

      // Spectator: every seat is an AI, so player 0's turn runs the loop.
      await controller.startNewGame({ playerCount: 2, spectator: true });
      controller.acceptMap();
      await settle();

      expectBouncedToTitle('AI turn');
    });

    it('bounces to the title when the board update throws at the end of a human turn', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      renderer.update.mockImplementation(() => {
        throw RENDER_ERROR;
      });

      controller.endHumanTurn();
      await settle();

      expectBouncedToTitle('End turn');
    });

    it('bounces to the title when the board update throws at the end of an AI turn', async () => {
      // runAI's default ends the turn at once, so the loop goes straight to endTurn.
      renderer.update.mockImplementation(() => {
        throw RENDER_ERROR;
      });

      await controller.startNewGame({ playerCount: 2, spectator: true });
      controller.acceptMap();
      await settle();

      expectBouncedToTitle('AI turn');
    });

    describe('with reinforcements to show', () => {
      beforeEach(async () => {
        const { applyAction } = await import('../../src/engine/index.js');
        const baseApplyAction = applyAction.getMockImplementation();
        override(applyAction, (state, action) => {
          const next = baseApplyAction(state, action);
          if (action.type !== 'END_TURN') return next;
          return { ...next, areas: next.areas.map((a, i) => (i === 1 ? { ...a, dice: 5 } : a)) };
        });
        store.setState({ preferences: { reducedMotion: 'off', animationSpeed: 1 } });
      });

      it('bounces to the title when the board update before the flash throws', async () => {
        await controller.startNewGame({ playerCount: 2, spectator: false });
        controller.acceptMap();
        renderer.update.mockImplementation(() => {
          throw RENDER_ERROR;
        });

        controller.endHumanTurn();
        await settle();

        expectBouncedToTitle('End turn');
        expect(renderer.animateReinforcements).not.toHaveBeenCalled();
      });

      /*
       * The flash itself is decoration on a board that is already up to date, so
       * its own catch keeps the game going: only the steps that leave the board
       * or the store half-done bounce.
       */
      it('plays on when only the reinforcement flash fails', async () => {
        renderer.animateReinforcements.mockRejectedValue(RENDER_ERROR);
        await controller.startNewGame({ playerCount: 2, spectator: false });
        controller.acceptMap();

        controller.endHumanTurn();
        await settle();

        expect(renderer.animateReinforcements).toHaveBeenCalled();
        expect(store.getState().screen).toBe('playing');
        expect(store.getState().error).toBeNull();
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('Reinforcement animation failed'),
          RENDER_ERROR
        );
        expect(rejections).toEqual([]);
      });
    });

    /**
     * Hold the next battle animation open, with a cancel that does NOT settle it,
     * so the abandoned game's failure arrives after the new game is running.
     *
     * @returns {(err: Error) => void} Fail the held animation.
     */
    function holdFailingBattle() {
      let failBattle = () => {};
      renderer.battle.play.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failBattle = reject;
          })
      );
      return err => failBattle(err);
    }

    it('leaves a new game alone when an abandoned human attack fails', async () => {
      const failBattle = holdFailingBattle();
      await startHumanAttack();
      controller.confirmAttack();
      await flushPromises();

      controller.goToTitle();
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      controller.handleTerritoryClick(1); // the new game's own selection

      failBattle(RENDER_ERROR);
      await settle();

      const state = store.getState();
      expect(state.screen).toBe('playing');
      expect(state.error).toBeNull();
      expect(state.gameState).toBeTruthy();
      expect(state.awaitingInput).toBe('selectTo');
      expect(state.selectedFrom).toBe(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Attack failed after its game ended'),
        RENDER_ERROR
      );
      expect(rejections).toEqual([]);
    });

    it('leaves a new game alone when an abandoned AI turn fails', async () => {
      const { runAI } = await import('../../src/engine/AIAdapter.js');
      let aiAttacks = true;
      override(runAI, () => (aiAttacks ? { from: 1, to: 2 } : null));
      const failBattle = holdFailingBattle();

      await controller.startNewGame({ playerCount: 2, spectator: true });
      controller.acceptMap();
      await flushPromises();
      expect(renderer.battle.play).toHaveBeenCalled();

      controller.goToTitle();
      aiAttacks = false;
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      failBattle(RENDER_ERROR);
      await settle();

      const state = store.getState();
      expect(state.screen).toBe('playing');
      expect(state.error).toBeNull();
      expect(state.gameState).toBeTruthy();
      expect(state.awaitingInput).toBe('selectFrom');
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('AI turn failed after its game ended'),
        RENDER_ERROR
      );
      expect(rejections).toEqual([]);
    });
  });

  /*
   * -----------------------------------------------------------------------
   * Renderer guard (C2 fix)
   * -----------------------------------------------------------------------
   */

  describe('renderer guard', () => {
    it('sets error when starting game without renderer', async () => {
      const noRendererStore = createGameStore();
      const noRendererController = createGameController(noRendererStore, null, soundManager);

      await noRendererController.startNewGame({ playerCount: 2, spectator: false });

      const state = noRendererStore.getState();
      expect(state.screen).toBe('title');
      expect(state.error).toContain('graphics');
    });

    /*
     * The other shape of a renderer that didn't come up: main.jsx assigns
     * gameRenderer before awaiting init(), and GameRenderer.init destroys and
     * rethrows on failure, so a renderer object survives with `initialized ===
     * false` and no usable hex grid (null, or already destroyed by init()'s own
     * cleanup). START used to carry it all the way to the playing screen — a
     * blank board, and the first Tab handing that grid to KeyboardController's
     * ring calls — with the `error: null` on the way in having wiped the WebGL
     * banner that said why. Now the start seam refuses it, the way
     * TitleAttractMode already refuses to run its decorative game on one.
     */
    it('refuses to start on a renderer whose init() failed', async () => {
      const failedStore = createGameStore();
      const failedRenderer = { ...createMockRenderer(), initialized: false };
      const failedController = createGameController(failedStore, failedRenderer, soundManager);

      await failedController.startNewGame({ playerCount: 2, spectator: false });

      const state = failedStore.getState();
      // Nothing started behind the banner: no screen change, no game, and no
      // drawMap left to no-op its way through one.
      expect(state.screen).toBe('title');
      expect(state.gameState).toBeNull();
      expect(state.error).toContain('graphics');
      expect(failedRenderer.drawMap).not.toHaveBeenCalled();
    });

    /*
     * The gridless renderer, at a SEAM rather than a start. That is why the four
     * unmount seams spell `renderer && renderer.hexGrid` where the mid-game call
     * sites settle for a bare `renderer` — the mid-game ones assume the board a
     * game is played on, while the seams are guarded alike — belt and braces
     * since the test above closed the one route that could reach them gridless
     * — rather than each argued from whole-app reachability.
     *
     * Reaching this state needs init() to have failed and a game to have been
     * started anyway, which the test above now rules out — so, like the lineup
     * seam pins, this holds the guard to its shape rather than covering a live
     * path. It is driven through a controller of its own, past the start guard
     * by construction. The game-over seam is the one driven here, and reaching
     * it runs through endHumanTurn, which swallows a rejection into
     * console.error — so a throw out of the seam would be invisible. `screen`
     * cannot catch it either: at this seam, as at all four, it is written by a
     * setState that lands before the guarded clear, so it reads the same
     * whether the call survived or threw. Hence the sound and the silent
     * console.
     */
    it('reaches the game-over seam on a renderer whose init never built a hex grid', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      override(applyAction, (state, action) =>
        action.type === 'END_TURN' ? { ...state, phase: 'gameOver', winner: 0 } : state
      );
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      try {
        const gridlessStore = createGameStore();
        const gridlessController = createGameController(
          gridlessStore,
          // initialized, but with no hex grid — the start guard reads the flag,
          // and this test is about what the seams do once a game is running.
          { ...createMockRenderer(), initialized: true, hexGrid: null },
          soundManager
        );

        await gridlessController.startNewGame({ playerCount: 2, spectator: false });
        gridlessController.acceptMap();
        gridlessController.endHumanTurn();
        await vi.runAllTimersAsync();
        await flushPromises();

        expect(gridlessStore.getState().screen).toBe('gameOver');
        // The line right after the guarded clear: proof the seam ran past it.
        expect(soundManager.play).toHaveBeenCalledWith('over');
        // endHumanTurn swallows a rejection into console.error, so a throw out
        // of the seam would otherwise be invisible here.
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  /*
   * -----------------------------------------------------------------------
   * Error messages in catch blocks (C3 fix)
   * -----------------------------------------------------------------------
   */

  describe('error messages in catch blocks', () => {
    it('sets error message on startNewGame failure', async () => {
      const { createGame } = await import('../../src/engine/index.js');
      createGame.mockImplementationOnce(() => {
        throw new Error('Map generation failed');
      });

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(store.getState().error).toBeTruthy();
      expect(store.getState().screen).toBe('title');
    });

    it('sets error message on rejectMap failure', async () => {
      await controller.startNewGame({ playerCount: 2, spectator: false });

      const { createGame } = await import('../../src/engine/index.js');
      createGame.mockImplementationOnce(() => {
        throw new Error('Map generation failed');
      });

      await controller.rejectMap();

      expect(store.getState().error).toBeTruthy();
      expect(store.getState().screen).toBe('title');
      // ...and the lineup goes back with it — see goToTitle and startNewGame's
      // own two exits: no route to the title leaves a game named behind it.
      expect(store.getState().playerNames).toEqual([]);
    });

    it('clears error on successful game start', async () => {
      store.setState({ error: 'Previous error' });

      await controller.startNewGame({ playerCount: 2, spectator: false });

      expect(store.getState().error).toBeNull();
    });
  });

  /*
   * -----------------------------------------------------------------------
   * Visual effects and reduced motion
   * -----------------------------------------------------------------------
   */

  describe('visual effects and reduced motion', () => {
    it('calls playCelebration on game over when reduced motion is off', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      store.setState({ preferences: { reducedMotion: 'off', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'ATTACK') {
          return {
            ...state,
            phase: 'gameOver',
            winner: 0,
            history: [
              ...state.history,
              {
                type: 'ATTACK',
                from: action.from,
                to: action.to,
                result: {
                  success: true,
                  attackerRoll: { values: [6], total: 6 },
                  defenderRoll: { values: [1], total: 1 },
                },
              },
            ],
          };
        }
        return state;
      });

      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();

      for (let i = 0; i < 3; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }

      expect(renderer.playCelebration).toHaveBeenCalledWith(0, expect.any(Object));
      expect(store.getState().screen).toBe('gameOver');
    });

    it('skips playCelebration when reduced motion is on', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      store.setState({ preferences: { reducedMotion: 'on', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'ATTACK') {
          return {
            ...state,
            phase: 'gameOver',
            winner: 0,
            history: [
              ...state.history,
              {
                type: 'ATTACK',
                from: action.from,
                to: action.to,
                result: {
                  success: true,
                  attackerRoll: { values: [6], total: 6 },
                  defenderRoll: { values: [1], total: 1 },
                },
              },
            ],
          };
        }
        return state;
      });

      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();

      for (let i = 0; i < 3; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }

      expect(renderer.playCelebration).not.toHaveBeenCalled();
      expect(store.getState().screen).toBe('gameOver');
    });

    it('calls playParticleEffect on successful human attack', async () => {
      store.setState({ preferences: { reducedMotion: 'off', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      // Default applyAction mock returns success for ATTACK
      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();

      for (let i = 0; i < 3; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }

      expect(renderer.playParticleEffect).toHaveBeenCalled();
    });

    it('calls screenShake when total dice >= 10', async () => {
      store.setState({ preferences: { reducedMotion: 'off', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      // Give areas high dice so totalDice >= 10
      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: [
            gs.areas[0],
            { ...gs.areas[1], dice: 6 },
            { ...gs.areas[2], dice: 5 },
            gs.areas[3],
          ],
        },
      });

      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();

      for (let i = 0; i < 3; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }

      expect(renderer.screenShake).toHaveBeenCalled();
    });

    it('skips visual effects when reduced motion is on', async () => {
      store.setState({ preferences: { reducedMotion: 'on', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: [
            gs.areas[0],
            { ...gs.areas[1], dice: 6 },
            { ...gs.areas[2], dice: 5 },
            gs.areas[3],
          ],
        },
      });

      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      controller.confirmAttack();

      for (let i = 0; i < 3; i++) {
        await vi.runAllTimersAsync();
        await flushPromises();
      }

      expect(renderer.playParticleEffect).not.toHaveBeenCalled();
      expect(renderer.screenShake).not.toHaveBeenCalled();
    });

    it('continues to screen shake when particle effect throws', async () => {
      store.setState({ preferences: { reducedMotion: 'off', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      // Give areas high dice so totalDice >= 10
      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: [
            gs.areas[0],
            { ...gs.areas[1], dice: 6 },
            { ...gs.areas[2], dice: 5 },
            gs.areas[3],
          ],
        },
      });

      renderer.playParticleEffect.mockImplementation(() => {
        throw new Error('Particle effect broken');
      });
      // try/finally, not a trailing restore: a failed assertion here would
      // otherwise leave console.error stubbed for every test after it.
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        controller.handleTerritoryClick(1);
        controller.handleTerritoryClick(2);
        controller.confirmAttack();

        for (let i = 0; i < 3; i++) {
          await vi.runAllTimersAsync();
          await flushPromises();
        }

        expect(renderer.screenShake).toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('Particle'),
          expect.any(Error)
        );
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('still calls particle effect when screenShake throws', async () => {
      store.setState({ preferences: { reducedMotion: 'off', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: [
            gs.areas[0],
            { ...gs.areas[1], dice: 6 },
            { ...gs.areas[2], dice: 5 },
            gs.areas[3],
          ],
        },
      });

      renderer.screenShake.mockImplementation(() => {
        throw new Error('Screen shake broken');
      });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        controller.handleTerritoryClick(1);
        controller.handleTerritoryClick(2);
        controller.confirmAttack();

        for (let i = 0; i < 3; i++) {
          await vi.runAllTimersAsync();
          await flushPromises();
        }

        expect(renderer.playParticleEffect).toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('Screen shake'),
          expect.any(Error)
        );
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('calls animateReinforcements when reinforcements happen', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      store.setState({ preferences: { reducedMotion: 'off', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      /*
       * Mock END_TURN to add dice to area 1 (reinforcement).
       * Use an array for areas so .length works in the reinforcement diff loop.
       */
      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          const prevAreas = state.areas;
          const newAreas = [
            null,
            { ...prevAreas[1], dice: 5 }, // was 3, now 5
            prevAreas[2],
            prevAreas[3],
          ];
          return {
            ...state,
            currentPlayerIndex: 1,
            areas: newAreas,
            history: [...state.history, { type: 'END_TURN' }],
          };
        }
        return state;
      });

      /*
       * Also ensure the current game state uses an array for areas
       * so the diceBefore snapshot loop works
       */
      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: [null, gs.areas[1], gs.areas[2], gs.areas[3]],
        },
      });

      await controller.endHumanTurn();

      expect(renderer.animateReinforcements).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ areaId: 1, oldDice: 3, newDice: 5 })])
      );
    });

    it('skips animateReinforcements when reduced motion is on', async () => {
      const { applyAction } = await import('../../src/engine/index.js');
      store.setState({ preferences: { reducedMotion: 'on', animationSpeed: 1 } });

      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();

      applyAction.mockImplementationOnce((state, action) => {
        if (action.type === 'END_TURN') {
          const prevAreas = state.areas;
          const newAreas = [null, { ...prevAreas[1], dice: 5 }, prevAreas[2], prevAreas[3]];
          return {
            ...state,
            currentPlayerIndex: 1,
            areas: newAreas,
            history: [...state.history, { type: 'END_TURN' }],
          };
        }
        return state;
      });

      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: [null, gs.areas[1], gs.areas[2], gs.areas[3]],
        },
      });

      await controller.endHumanTurn();

      expect(renderer.animateReinforcements).not.toHaveBeenCalled();
      // But renderer.update should still be called
      expect(renderer.update).toHaveBeenCalled();
    });
  });
  /*
   * -----------------------------------------------------------------------
   * Board hints (candidateAreas)
   * -----------------------------------------------------------------------
   *
   * The controller is the single owner of the mapping — it derives the set from
   * the engine's own getValidMoves, publishes it as store.candidateAreas for
   * the UI, and paints it via HexGridRenderer. So what the board offers and
   * what the rules allow cannot drift apart, and nothing is offered to a player
   * who isn't there.
   */

  describe('board hints', () => {
    let getValidMoves;

    beforeEach(async () => {
      ({ getValidMoves } = await import('../../src/engine/index.js'));
      // Two attackers, one of them with two reachable targets.
      override(getValidMoves, () => [
        { from: 1, to: 2, attackerDice: 3, defenderDice: 2 },
        { from: 1, to: 3, attackerDice: 3, defenderDice: 1 },
        { from: 5, to: 2, attackerDice: 2, defenderDice: 2 },
      ]);
    });

    async function startPlaying(overrides = {}) {
      await controller.startNewGame({ playerCount: 2, spectator: false, ...overrides });
      controller.acceptMap();
    }

    it('offers every territory that can attack while awaiting a source', async () => {
      await startPlaying();

      expect(store.getState().candidateAreas).toEqual([1, 5]); // unique `from` ids
      expect(renderer.hexGrid.setCandidateHighlights).toHaveBeenLastCalledWith([1, 5], 'attacker');
    });

    it('narrows to the reachable enemies once a source is picked', async () => {
      await startPlaying();
      renderer.hexGrid.setCandidateHighlights.mockClear();
      getValidMoves.mockClear();

      controller.handleTerritoryClick(1);

      // Source legality, candidates and noValidMoves share one move list.
      expect(getValidMoves).toHaveBeenCalledTimes(1);
      expect(store.getState().candidateAreas).toEqual([2, 3]);
      expect(renderer.hexGrid.setCandidateHighlights).toHaveBeenLastCalledWith([2, 3], 'target');
      /*
       * And they are still up at the end of the click. Selecting a source calls
       * clearSelectionHighlights() first, so painting before clearing would
       * leave the real board bare with the call log looking identical.
       */
      expect(renderer.hexGrid.candidatesUp).toBe(true);
    });

    it('repaints for a re-picked source rather than leaving the old targets up', async () => {
      await startPlaying();
      controller.handleTerritoryClick(1);
      expect(store.getState().candidateAreas).toEqual([2, 3]);
      /*
       * Re-pick the same source against a narrower move list — area 1 can now
       * only reach 3 — and the board has to follow. A source with NO reach left
       * is not the case to drive here: since #204 the click that picks it is
       * itself rejected, so the old targets stay up precisely because the
       * selection did too.
       */
      override(getValidMoves, () => [{ from: 1, to: 3, attackerDice: 3, defenderDice: 1 }]);

      controller.handleTerritoryClick(1);

      expect(store.getState().candidateAreas).toEqual([3]);
      expect(renderer.hexGrid.setCandidateHighlights).toHaveBeenLastCalledWith([3], 'target');
    });

    it('re-narrows to the new source when a different own territory is picked', async () => {
      await startPlaying();
      /*
       * The branch a player hits constantly: changing your mind about the
       * source mid-selection. The fixture board only has areas 1-3, so give
       * player 0 a second attacker (area 5) with an enemy neighbor to switch to.
       */
      const gs = store.getState().gameState;
      store.setState({
        gameState: {
          ...gs,
          areas: { ...gs.areas, 5: { owner: 0, dice: 2, neighborAreaIds: [2] } },
        },
      });

      controller.handleTerritoryClick(1);
      expect(store.getState().candidateAreas).toEqual([2, 3]);

      renderer.hexGrid.setCandidateHighlights.mockClear();
      controller.handleTerritoryClick(5);

      expect(store.getState().selectedFrom).toBe(5);
      expect(store.getState().candidateAreas).toEqual([2]); // area 5's reach only
      expect(renderer.hexGrid.setCandidateHighlights).toHaveBeenLastCalledWith([2], 'target');
      expect(renderer.hexGrid.candidatesUp).toBe(true);
    });

    it('publishes an empty set — not null — when it is your move but nothing qualifies', async () => {
      /*
       * `[]` and `null` are different states: `[]` says "your move, no legal
       * attacks" (which an observer could word as such), `null` says "no hint
       * applies at all". Collapsing them would lose that.
       */
      override(getValidMoves, () => []);
      await startPlaying();

      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(store.getState().candidateAreas).toEqual([]);
      expect(renderer.hexGrid.clearCandidateHighlights).toHaveBeenCalled();
      expect(renderer.hexGrid.candidatesUp).toBe(false);
    });

    it('takes the offer down for the attack, then re-arms it afterwards', async () => {
      await startPlaying();
      controller.handleTerritoryClick(1);

      controller.handleTerritoryClick(2);
      const attack = controller.confirmAttack();
      // Mid-animation: input is blocked, so nothing is on offer.
      expect(store.getState().candidateAreas).toBeNull();

      await attack;
      await vi.runAllTimersAsync();

      // Back to awaiting a source on the post-attack board.
      expect(store.getState().awaitingInput).toBe('selectFrom');
      expect(store.getState().candidateAreas).toEqual([1, 5]);
      // ...and actually painted: the post-attack seam clears every highlight
      // before it re-arms, so the two must not be the other way round.
      expect(renderer.hexGrid.candidatesUp).toBe(true);
    });

    it('clears the offer when the turn ends', async () => {
      await startPlaying();
      expect(store.getState().candidateAreas).toEqual([1, 5]);

      await controller.endHumanTurn();

      expect(store.getState().candidateAreas).toBeNull();
      expect(renderer.hexGrid.clearCandidateHighlights).toHaveBeenCalled();
    });

    it('clears the offer when the game is abandoned', async () => {
      await startPlaying();
      renderer.hexGrid.clearHighlights.mockClear(); // count only the quit's call

      controller.goToTitle();

      expect(store.getState().candidateAreas).toBeNull();
      expect(renderer.hexGrid.clearHighlights).toHaveBeenCalled();
      expect(renderer.hexGrid.candidatesUp).toBe(false);
    });

    it('offers nothing in spectator mode', async () => {
      await startPlaying({ spectator: true });
      expect(store.getState().humanPlayerIndex).toBeNull();
      expect(store.getState().candidateAreas).toBeNull();
      expect(renderer.hexGrid.setCandidateHighlights).not.toHaveBeenCalled();
    });

    it('offers nothing on an opponent turn', async () => {
      await startPlaying();
      const gs = store.getState().gameState;
      store.setState({ gameState: { ...gs, currentPlayerIndex: 1 }, awaitingInput: null });

      controller.refreshCandidateHighlights();

      expect(store.getState().candidateAreas).toBeNull();
    });

    /*
     * The controller under test is built without a preferences manager, so the
     * store's `preferences` copy is the fallback source it reads — which is what
     * these two drive. The test below covers the other, primary source.
     */
    it('offers nothing while the board-hints preference is off', async () => {
      store.setState({ preferences: { ...store.getState().preferences, boardHints: 'off' } });
      await startPlaying();

      expect(store.getState().candidateAreas).toBeNull();
      expect(renderer.hexGrid.setCandidateHighlights).not.toHaveBeenCalled();
      expect(renderer.hexGrid.clearCandidateHighlights).toHaveBeenCalled();
    });

    it('picks the offer back up when the preference is turned on mid-game', async () => {
      store.setState({ preferences: { ...store.getState().preferences, boardHints: 'off' } });
      await startPlaying();
      expect(store.getState().candidateAreas).toBeNull();

      // What main.jsx does on a preferences change.
      store.setState({ preferences: { ...store.getState().preferences, boardHints: 'on' } });
      controller.refreshCandidateHighlights();

      expect(store.getState().candidateAreas).toEqual([1, 5]);
      expect(renderer.hexGrid.setCandidateHighlights).toHaveBeenLastCalledWith([1, 5], 'attacker');
    });

    it('reads the preference from the manager, not the store copy', async () => {
      /*
       * The store's `preferences` is a mirror, kept fresh only because main.jsx
       * registers the prefs→store sync subscriber before the hints one. Reading
       * it here would make the board's correctness depend on that registration
       * order; the manager is the source of truth (isReducedMotion treats it the
       * same way). Set the two in conflict — manager 'off', mirror 'on' — and
       * the manager has to win.
       */
      const prefsManager = {
        get: vi.fn(key => (key === 'boardHints' ? 'off' : undefined)),
        effectiveReducedMotion: vi.fn(() => true),
      };
      const managedStore = createGameStore();
      managedStore.setState({
        preferences: { ...managedStore.getState().preferences, boardHints: 'on' },
      });
      const managedRenderer = createMockRenderer();
      const managed = createGameController(
        managedStore,
        managedRenderer,
        soundManager,
        prefsManager
      );

      await managed.startNewGame({ playerCount: 2, spectator: false });
      managed.acceptMap();

      expect(prefsManager.get).toHaveBeenCalledWith('boardHints');
      expect(managedStore.getState().preferences.boardHints).toBe('on'); // the stale mirror
      expect(managedStore.getState().candidateAreas).toBeNull();
      expect(managedRenderer.hexGrid.setCandidateHighlights).not.toHaveBeenCalled();
    });
  });

  /*
   * -----------------------------------------------------------------------
   * Keyboard focus ring across the mid-game seams (#211 item 3)
   * -----------------------------------------------------------------------
   *
   * The ring is the keyboard's cursor, not a selection: it marks where DOM
   * focus is and where the next arrow steps from. So every seam that ends an
   * attack, picks a source, or plays an AI turn has to clear the selection and
   * the hints WITHOUT touching it — that is what clearSelectionHighlights() is
   * for. Before the split all six ran clearHighlights() and a keyboard player
   * finished every attack with focus on the target and nothing on screen.
   */
  describe('keyboard focus ring', () => {
    let applyAction, getValidMoves, runAI;

    /*
     * Only getValidMoves needs an implementation of its own: the module
     * factory's createGame, applyAction and runAI already do exactly what these
     * tests want (a fresh makeGameState, END_TURN advancing the player, ATTACK
     * appending a win, an AI that ends its turn), and they still do by the time
     * the file reaches here — every lasting swap of an engine mock in this file
     * now goes through the outer describe's override(), so each is put back
     * before the next test (#211 item 3's follow-up finished the conversion; the
     * sharp edge was the invalidCount test's END_TURN counter, which left in
     * place ends every later turn in game over). The direct `mockImplementation`
     * calls left are on the renderer mock, which beforeEach builds fresh per
     * test, and on console spies, each restored at its own site (a finally, an
     * afterEach, or an inline call — there is no `restoreMocks` in the vitest
     * config to do it for them).
     *
     * `mockImplementationOnce` is used only where the consuming call is
     * guaranteed inside the same test ('survives an attack the engine rejects'):
     * vi.clearAllMocks() does not drain a once-queue, so one left unconsumed
     * would silently eat a later test's move.
     */
    beforeEach(async () => {
      ({ applyAction, getValidMoves } = await import('../../src/engine/index.js'));
      ({ runAI } = await import('../../src/engine/AIAdapter.js'));
      // The human's only legal attack. Deliberately the whole list, so FOCUSED
      // below is neither a hint source nor a hint target.
      override(getValidMoves, () => [{ from: 1, to: 2, attackerDice: 3, defenderDice: 2 }]);
    });

    /**
     * One AI attack, then end of turn. The move has to appear in whatever
     * getValidMoves returns — the AI loop validates against it — so a caller
     * passing its own move overrides that list too.
     */
    function aiPlaysOneAttack(move = { from: 1, to: 2 }) {
      let played = false;
      override(runAI, () => {
        if (played) return null;
        played = true;
        return move;
      });
    }

    const FOCUSED = 3; // the human's other territory: never the source, never the target

    /**
     * A game in progress with the keyboard parked on a territory — both halves
     * of the mirror set, exactly as KeyboardController's focusin listener leaves
     * them — and the clear calls counted from zero.
     */
    async function playingWithFocus() {
      await controller.startNewGame({ playerCount: 2, spectator: false });
      controller.acceptMap();
      await flushPromises();
      store.setState({ focusedAreaId: FOCUSED });
      renderer.hexGrid.setFocusHighlight(FOCUSED);
      renderer.hexGrid.clearHighlights.mockClear();
      renderer.hexGrid.clearSelectionHighlights.mockClear();
      renderer.hexGrid.clearFocusHighlight.mockClear();
    }

    /** The ring is still painted, still on the same territory, and nothing wiped it. */
    function expectRingSurvived() {
      expect(renderer.hexGrid.focusUp).toBe(true);
      expect(store.getState().focusedAreaId).toBe(FOCUSED);
      expect(renderer.hexGrid.clearHighlights).not.toHaveBeenCalled();
      expect(renderer.hexGrid.clearFocusHighlight).not.toHaveBeenCalled();
      expect(renderer.hexGrid.clearSelectionHighlights).toHaveBeenCalled();
    }

    it('survives a human attack, so the ring is where the next arrow steps from', async () => {
      await playingWithFocus();

      controller.handleTerritoryClick(1); // source
      controller.handleTerritoryClick(2); // preview
      await controller.confirmAttack();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().awaitingInput).toBe('selectFrom'); // the attack really ran
      expectRingSurvived();
    });

    it('survives an attack the engine rejects', async () => {
      await playingWithFocus();
      applyAction.mockImplementationOnce(() => {
        throw new Error('Invalid attack');
      });

      controller.handleTerritoryClick(1);
      controller.handleTerritoryClick(2);
      await controller.confirmAttack();
      await vi.runAllTimersAsync();

      expect(store.getState().selectedFrom).toBeNull(); // the catch path really ran
      expectRingSurvived();
    });

    it('survives picking a source and picking it again', async () => {
      await playingWithFocus();

      controller.handleTerritoryClick(1); // selectFrom
      expect(store.getState().awaitingInput).toBe('selectTo');
      expect(renderer.hexGrid.focusUp).toBe(true);

      controller.handleTerritoryClick(1); // re-pick, still in selectTo

      expect(store.getState().selectedFrom).toBe(1);
      expectRingSurvived();
    });

    it('a parked focus survives a whole AI turn — the AI attacks under it', async () => {
      await playingWithFocus();
      aiPlaysOneAttack();

      controller.endHumanTurn();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(renderer.battle.play).toHaveBeenCalled(); // the AI attack really animated
      expectRingSurvived();
    });

    /*
     * "Whoever ends up owning it" — the clause of the item-3 decision that #214
     * left argued (from redrawTerritory repainting in place) rather than pinned,
     * because the browser run never saw the AI take the focused territory. Here
     * it does: the AI attacks FOCUSED itself and wins it. The ring is a cursor,
     * not a claim of ownership — it marks where DOM focus is and where the next
     * arrow steps from — so it stays on the territory that just changed hands.
     */
    it('survives the AI conquering the focused territory itself', async () => {
      await playingWithFocus();
      // The AI (player 1, area 2) attacks the human's FOCUSED neighbour...
      override(getValidMoves, () => [{ from: 2, to: FOCUSED }]);
      aiPlaysOneAttack({ from: 2, to: FOCUSED });
      // ...and wins it. The module mock's ATTACK already hands the target to the
      // attacker but leaves the dice where they were, so the dice a won attack
      // moves onto it are all that is layered on top of it here.
      const applyBase = applyAction.getMockImplementation();
      override(applyAction, (state, action) => {
        const next = applyBase(state, action);
        if (action.type !== 'ATTACK') return next;
        return {
          ...next,
          areas: {
            ...next.areas,
            [action.to]: { ...next.areas[action.to], dice: 2 },
          },
        };
      });

      controller.endHumanTurn();
      await vi.runAllTimersAsync();
      await flushPromises();

      /*
       * Non-vacuous: the attack has to have been aimed at FOCUSED and to have
       * taken it, or "the ring survived" would just be the previous test again
       * with the AI hitting something else.
       */
      const gameState = store.getState().gameState;
      expect(gameState.history.find(entry => entry.type === 'ATTACK')).toMatchObject({
        from: 2,
        to: FOCUSED,
      });
      expect(gameState.areas[FOCUSED].owner).toBe(1);
      expectRingSurvived();
    });

    it('the AI-aborted cleanup leaves the focus layer to the seam that aborted it', async () => {
      await playingWithFocus();
      aiPlaysOneAttack();
      let finishBattle = () => {};
      renderer.battle.play.mockImplementation(
        () => new Promise(resolve => (finishBattle = resolve))
      );
      renderer.battle.cancel.mockImplementation(() => finishBattle());

      controller.endHumanTurn();
      await vi.advanceTimersByTimeAsync(2000);
      expect(renderer.battle.play).toHaveBeenCalled(); // the AI attack is mid-roll
      renderer.hexGrid.clearSelectionHighlights.mockClear();

      // A new game owns both clears. The old loop must never touch its focus.
      await controller.startNewGame({ playerCount: 2, spectator: false });
      finishBattle();
      await vi.runAllTimersAsync();
      await flushPromises();

      expect(store.getState().focusedAreaId).toBeNull();
      expect(renderer.hexGrid.focusUp).toBe(false);
      expect(renderer.hexGrid.clearFocusHighlight).toHaveBeenCalledTimes(1); // startNewGame's
      expect(renderer.hexGrid.clearHighlights).not.toHaveBeenCalled();
      expect(renderer.hexGrid.clearSelectionHighlights).toHaveBeenCalled();
    });
  });
});
