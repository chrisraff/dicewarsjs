// @vitest-environment jsdom
/**
 * The worker's seeded matches, flags and failure behavior are covered in
 * tests/arena/competition.test.js. These tests drive both launchers across
 * the message boundary, including cancellation with late messages in flight.
 */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import BotCompetition from '../../src/ui/BotCompetition.jsx';
import { uiHost } from './fixtures.js';
import { standings } from './hubFixtures.js';

const container = uiHost();
let worker;
const button = text => [...container.querySelectorAll('button')].find(b => b.textContent === text);
const click = label => act(() => button(label).click());
const message = data => act(() => worker.onmessage({ data }));

function mount(screen = 'arena') {
  const onViewReplay = vi.fn();
  act(() => render(h(BotCompetition, { screen, onViewReplay }), container));
  return onViewReplay;
}

beforeEach(() => {
  vi.stubGlobal(
    'Worker',
    vi.fn(() => {
      worker = { postMessage: vi.fn(), terminate: vi.fn() };
      return worker;
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('groups just the playable bots and reflects selection changes', () => {
  mount();
  const names = label =>
    [...container.querySelectorAll(`[role="group"][aria-label="${label}"] button`)].map(
      b => b.textContent
    );
  expect(names('Self-play bots')).toEqual(['Conqueror', 'Blitz', 'Survivor']);
  expect(names('General bots')).toEqual(['Lookahead', 'Strategist', 'Adaptive', 'Default']);
  const pressed = () => button('Conqueror').getAttribute('aria-pressed');
  expect(pressed()).toBe('true');
  click('Conqueror');
  expect(pressed()).toBe('false');
  click('Conqueror');
  expect(pressed()).toBe('true');
});

it.each([
  ['arena', 'Run arena', 'arena', 25],
  ['tournament', 'Start tournament', 'round-robin', 3],
])(
  '%s sends the selected roster and shows progress until the worker finishes',
  (screen, launch, format, games) => {
    const view = mount(screen);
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
  }
);

describe('Competition worker', () => {
  const launch = 'Run arena';
  it('surfaces errors only on the flagged bot and keeps failure counts visible', () => {
    mount();
    click(launch);
    message({ result: { ...standings, failedGames: 1, flagged: [{ name: 'Blitz', errors: 30 }] } });
    const [good, broken] = container.querySelectorAll('tbody tr');
    expect(broken.textContent).toContain('Blitz');
    expect(broken.textContent).toContain('30 error turns');
    expect(good.textContent).not.toContain('⚠');
    expect(container.textContent).toContain('1 failed');
  });

  it('does not pull focus back from Settings when the results arrive', () => {
    mount();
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
    mount();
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
    mount();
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
    mount();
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
  Worker.mockImplementationOnce(() => {
    throw new Error('Workers are unavailable');
  });
  mount();
  click('Run arena');
  expect(container.querySelector('[role="alert"]').textContent).toContain(
    'Workers are unavailable'
  );
  expect(button('Run arena').disabled).toBe(false);
});

it('shows partial arena results, average turns and early stops without a replay', () => {
  mount();
  click('5');
  click('Run arena');
  expect(container.querySelector('progress').max).toBe(5);
  message({ result: { ...standings, failedGames: 3, avgTurns: 74, aborted: true, replay: null } });
  expect(container.textContent).toContain('74 turns per game');
  expect(container.textContent).toContain('Stopped early');
  expect(button('View last replay')).toBeUndefined();
});

it('reports a full elimination bracket and displays its champion', () => {
  mount('tournament');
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
  mount('tournament');
  click('Start tournament');
  message({
    result: { ...standings, champion: 'Blitz', totalGames: 0, failedGames: 3, replay: null },
  });
  expect(container.querySelector('h2').textContent).toBe('Results');
  expect(container.textContent).toContain('No games finished');
  expect(container.querySelector('table')).toBeNull();
  expect(button('Change setup')).toBeTruthy();
});
