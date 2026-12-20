// @vitest-environment jsdom
/**
 * The worker's seeded matches, flags and failure behavior are covered in
 * tests/arena/competition.test.js. These tests drive both launchers across
 * the message boundary, including cancellation with late messages in flight.
 */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { ArenaScreen } from '../../src/ui/ArenaScreen.jsx';
import { TournamentScreen } from '../../src/ui/TournamentScreen.jsx';

let container;
let worker;
const button = text => [...container.querySelectorAll('button')].find(b => b.textContent === text);
const click = label => act(() => button(label).click());
const message = data => act(() => worker.onmessage({ data }));
const standings = {
  bots: [
    { name: 'Conqueror', wins: 3, gamesPlayed: 5, elo: 1210 },
    { name: 'Blitz', wins: 2, gamesPlayed: 5, elo: 1190 },
  ],
  flagged: [],
  totalGames: 5,
  failedGames: 0,
  replay: { version: 2, actions: [] },
};

function mount(Screen) {
  const onViewReplay = vi.fn();
  act(() => render(h(Screen, { onViewReplay }), container));
  return onViewReplay;
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  vi.stubGlobal(
    'Worker',
    class {
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        worker = this;
      }
    }
  );
});

afterEach(() => {
  act(() => render(null, container));
  container.remove();
  vi.unstubAllGlobals();
});

describe.each([
  [ArenaScreen, 'Run arena', 'arena', 25],
  [TournamentScreen, 'Start tournament', 'round-robin', 3],
])('%s', (Screen, launch, format, games) => {
  it('sends the selected roster and shows progress until the worker finishes', () => {
    const view = mount(Screen);
    click('Default');
    click(launch);
    expect(worker.postMessage).toHaveBeenCalledWith({
      mode: format,
      games,
      baseSeed: expect.any(Number),
      botIds: [
        'ai_conqueror',
        'ai_blitz',
        'ai_survivor',
        'ai_lookahead',
        'ai_strategist',
        'ai_adaptive',
      ],
    });
    expect(button('Blitz').matches(':disabled')).toBe(true);
    expect(container.querySelector('progress').value).toBe(0);
    message({ progress: 2 });
    expect(container.querySelector('progress').value).toBe(2);
    message({ result: standings });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(container.querySelector('progress')).toBeNull();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(container.querySelector('.lb-flag')).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('h2'));
    click('View last replay');
    expect(view).toHaveBeenCalledWith(standings.replay, expect.any(HTMLButtonElement));
    click('Change setup');
    expect(document.activeElement).toBe(button(launch));
    expect(button('Default').getAttribute('aria-pressed')).toBe('false');
  });

  it('surfaces errors only on the flagged bot and keeps failure counts visible', () => {
    mount(Screen);
    click(launch);
    message({ result: { ...standings, failedGames: 1, flagged: [{ name: 'Blitz', errors: 30 }] } });
    const [good, broken] = container.querySelectorAll('tbody tr');
    expect(broken.textContent).toContain('Blitz');
    expect(broken.textContent).toContain('30 error turns');
    expect(good.textContent).not.toContain('⚠');
    expect(container.textContent).toContain('1 failed');
  });

  it('does not pull focus back from Settings when the results arrive', () => {
    mount(Screen);
    click(launch);
    const settings = document.body.appendChild(document.createElement('button'));
    try {
      settings.focus();
      message({ result: standings });
      expect(document.activeElement).toBe(settings);
    } finally {
      settings.remove();
    }
  });

  it('stops mid-game, ignores stale results and terminates on leaving the screen', () => {
    mount(Screen);
    click(launch);
    const first = worker;
    click('Stop');
    expect(first.terminate).toHaveBeenCalledTimes(1);
    click(launch);
    act(() => first.onmessage({ data: { result: standings } }));
    act(() => first.onerror());
    expect(container.querySelector('progress')).toBeTruthy();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    act(() => render(null, container));
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('prevents a roster smaller than two without locking out other bots', () => {
    mount(Screen);
    for (const name of ['Conqueror', 'Blitz', 'Survivor', 'Adaptive', 'Default']) click(name);
    click('Strategist');
    expect(button('Strategist').getAttribute('aria-disabled')).toBe('true');
    expect(button('Strategist').getAttribute('aria-pressed')).toBe('true');
    click('Blitz');
    click('Strategist');
    expect(container.textContent).toContain('2 selected');
    click(launch);
    expect(worker.postMessage.mock.calls[0][0].botIds).toEqual(['ai_lookahead', 'ai_blitz']);
  });

  it('allows another run after a rejected request or a failed worker module', () => {
    mount(Screen);
    click(launch);
    message({ error: 'Invalid competition seed.' });
    expect(container.querySelector('[role="alert"]').textContent).toContain(
      'Invalid competition seed'
    );
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    click(launch);
    act(() => worker.onerror());
    expect(container.querySelector('[role="alert"]').textContent).toContain('Reload');
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    click(launch);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});

it('reports a blocked worker instead of leaving the Start control busy', () => {
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw new Error('Workers are unavailable');
      }
    }
  );
  mount(ArenaScreen);
  click('Run arena');
  expect(container.querySelector('[role="alert"]').textContent).toContain(
    'Workers are unavailable'
  );
  expect(button('Run arena').disabled).toBe(false);
});

it('shows partial arena results, average turns and early stops without a replay', () => {
  mount(ArenaScreen);
  click('5');
  click('Run arena');
  expect(container.querySelector('progress').max).toBe(5);
  message({ result: { ...standings, failedGames: 3, avgTurns: 74, aborted: true, replay: null } });
  expect(container.textContent).toContain('74 turns per game');
  expect(container.textContent).toContain('Stopped early');
  expect(button('View last replay')).toBeUndefined();
});

it('reports a full elimination bracket and displays its champion', () => {
  mount(TournamentScreen);
  click('Elimination');
  click('7');
  click('Start tournament');
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ mode: 'single-elimination', games: 7 })
  );
  expect(container.querySelector('progress').max).toBe(42);
  message({ result: { ...standings, champion: 'Blitz' } });
  expect(container.querySelector('h2').textContent).toBe('Blitz wins');
  expect(container.textContent).toContain('The bracket decides the winner');
});

it('does not crown an arbitrary winner when all tournament games fail', () => {
  mount(TournamentScreen);
  click('Start tournament');
  message({
    result: { ...standings, champion: 'Blitz', totalGames: 0, failedGames: 3, replay: null },
  });
  expect(container.querySelector('h2').textContent).toBe('Results');
  expect(container.textContent).toContain('No games finished');
  expect(container.querySelector('table')).toBeNull();
  expect(button('Change setup')).toBeTruthy();
});
