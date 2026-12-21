// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { App } from '../../src/ui/App.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { createDailyChallenge } from '../../src/game/dailyChallenge.js';
import { isLeaderboardEnabled } from '../../src/game/dailyLeaderboard.js';
import { formatDailyShare } from '../../src/game/dailyShare.js';
import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import { declaredOnce } from '../helpers/cssSheets.js';
import { click, uiHost, makeGameState } from './fixtures.js';

vi.mock('../../src/game/dailyLeaderboard.js', async importOriginal => ({
  ...(await importOriginal()),
  isLeaderboardEnabled: vi.fn(),
}));

const host = uiHost();
const find = selector => host.querySelector(selector);
const buttons = selector =>
  [...host.querySelectorAll(`${selector} button`)].map(b => b.textContent);
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent === text);
const press = label => click(button(label));
const dailyChallenge = createDailyChallenge('2026-09-07');
const outcome = { won: true, drew: false, turns: 9, attacks: 37, captures: 36 };
const dailyResult = { official: true, available: true, streak: 3, outcome };
const shareText = formatDailyShare({ ...outcome, date: dailyChallenge.date, streak: 3 });
const live = () => find('#dw-daily-status');
const remembered = 'dicewars_daily_name';
const flush = () =>
  act(async () => {
    await Promise.resolve();
  });

function mount(state = {}, controller = {}) {
  const store = createGameStore({
    screen: 'gameOver',
    gameState: makeGameState({ winner: 0 }),
    playerNames: ['You', 'Blitz'],
    currentReplay: {},
    ...state,
  });
  const actions = {
    goToTitle: vi.fn(),
    retryGame: vi.fn(),
    startDailyGame: vi.fn(),
    viewGameReplay: vi.fn(),
    openRules: vi.fn(),
    startSpectate: vi.fn(),
    submitDailyScore: vi.fn(),
    ...controller,
  };
  act(() => render(h(App, { store, controller: actions }), host));
  return { store, ...actions };
}

function scored(state = {}, submitDailyScore = vi.fn()) {
  return mount({ dailyChallenge, dailyResult, ...state }, { submitDailyScore });
}

beforeEach(() => {
  localStorage.clear();
  isLeaderboardEnabled.mockReturnValue(false);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  [0, {}, 'You win!', null],
  [1, { gameOverReason: 'turnLimit' }, 'Game over', 'Blitz wins!'],
  [1, { playerNames: [] }, 'Game over', 'Player 2 wins!'],
  [1, { humanEliminated: true }, 'Game over', 'You were eliminated!'],
  [null, { gameOverReason: 'turnLimit' }, 'Game over', 'Draw: turn limit reached'],
  [null, {}, 'Game over', null],
])('reports winner %s with %j', (winner, state, heading, subtitle) => {
  mount({ gameState: makeGameState({ winner }), ...state });
  expect(find('h1').textContent).toBe(heading);
  const line = find('.result-head p');
  expect(line?.textContent ?? null).toBe(subtitle);
  expect(Boolean(line?.querySelector('.tt-badge'))).toBe(Boolean(subtitle?.endsWith('wins!')));
});

it.each([
  [false, PLAYER_COLORS_CSS],
  [true, COLORBLIND_PLAYER_COLORS_CSS],
])('colors the badge and keeps the winner legible (color-blind %s)', (colorBlindMode, palette) => {
  mount({ gameState: makeGameState({ winner: 1 }), preferences: { colorBlindMode } });
  expect(
    find('.result-head p .tt-badge[aria-hidden="true"]').style.getPropertyValue('--seat')
  ).toBe(palette[1]);
  expect(find('.result-head p').style.color).toBe('');
  expect(find('h1').style.color).toBe('');
  expect(declaredOnce('results', '.result-head', 'color')).toBe('var(--ui-text)');
});

it('leads with Home and History after a win and lets a short card scroll Home into view', () => {
  const focus = vi.spyOn(HTMLElement.prototype, 'focus');
  const actions = mount({ error: 'Could not restore the board.' });
  expect(find('[role="alert"]').textContent).toBe('Could not restore the board.');
  expect(button('Home')).toBe(document.activeElement);
  expect(focus).toHaveBeenCalledWith();
  expect(button('Home').hasAttribute('aria-label')).toBe(false);
  expect(buttons('.result-actions')).toEqual(['Home', 'History']);
  expect(buttons('.result-links')).toEqual(['Try again']);
  press('History');
  press('Try again');
  expect(actions.viewGameReplay).toHaveBeenCalledOnce();
  expect(actions.retryGame).toHaveBeenCalledOnce();
  expect(actions.goToTitle).not.toHaveBeenCalled();
  press('Home');
  expect(actions.goToTitle).toHaveBeenCalledOnce();
});

it('keeps retry secondary without a recording', () => {
  mount({ currentReplay: null });
  expect(buttons('.result-actions')).toEqual(['Home']);
  expect(buttons('.result-links')).toEqual(['Try again']);
});

it('offers a retry first after elimination and keeps review actions independent', () => {
  const actions = mount({ humanEliminated: true, gameState: makeGameState() });
  expect(buttons('.result-actions')).toEqual(['Home', 'Try again']);
  expect(buttons('.result-links')).toEqual(['History', 'Spectate', 'How to play']);
  for (const label of buttons('.result-links')) press(label);
  expect(actions.viewGameReplay).toHaveBeenCalledOnce();
  expect(actions.startSpectate).toHaveBeenCalledOnce();
  expect(actions.openRules).toHaveBeenCalledOnce();
  expect(actions.goToTitle).not.toHaveBeenCalled();
});

it('waits for Rules to close and leaves subsequent focus returns to the dialog', () => {
  const { store } = mount({ rulesOpen: true });
  expect(find('[role="dialog"]').contains(document.activeElement)).toBe(true);
  act(() => store.setState({ rulesOpen: false }));
  expect(document.activeElement).toBe(button('Home'));
  const history = button('History');
  history.focus();
  act(() => store.setState({ rulesOpen: true }));
  act(() => store.setState({ rulesOpen: false }));
  expect(document.activeElement).toBe(history);
});

it('focuses the first share control, and retries a daily as practice', () => {
  const actions = scored({
    matchJournal: {
      ...outcome,
      finished: true,
      peakTerritories: 20,
      peakIncome: 12,
      points: [
        { turn: 0, territories: 5 },
        { turn: 9, territories: 20 },
      ],
    },
  });
  expect(find('.dw-report').textContent).toContain('36 of 37 attacks won');
  expect(find('.dw-report-note').textContent).toContain('same board');
  expect(document.activeElement).toBe(button('Copy result'));
  expect(find('form')).toBeNull();
  expect(button('Share')).toBeUndefined();
  expect(buttons('.result-links')).toEqual(['Practice again']);
  press('Practice again');
  expect(actions.retryGame).toHaveBeenCalledOnce();
  expect(actions.startDailyGame).not.toHaveBeenCalled();
});

it.each([false, true])(
  'hides all sharing and posting without a scored outcome (practice %s)',
  practice => {
    isLeaderboardEnabled.mockReturnValue(true);
    scored({
      dailyChallenge: { ...dailyChallenge, practice },
      dailyResult: { official: !practice },
    });
    if (practice) expect(host.textContent).toContain('Practice run · not scored');
    expect(button('Copy result')).toBeUndefined();
    expect(find('form')).toBeNull();
    expect(document.activeElement).toBe(button('Home'));
  }
);

it.each([true, false])('uses the frozen outcome for a turn-cap finish (drew %s)', drew => {
  const writeText = vi.fn().mockResolvedValue();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const frozen = { ...outcome, won: false, drew, turns: drew ? 40 : 12 };
  scored({
    gameState: makeGameState(),
    gameOverReason: 'turnLimit',
    humanEliminated: !drew,
    dailyResult: { ...dailyResult, outcome: frozen, record: { official: outcome } },
  });
  press('Copy result');
  expect(writeText).toHaveBeenCalledWith(
    formatDailyShare({ ...frozen, date: dailyChallenge.date, streak: 3 })
  );
});

it('announces repeated copies outside the focused button and clears only its own notice', async () => {
  vi.useFakeTimers();
  const writeText = vi.fn().mockResolvedValue();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  isLeaderboardEnabled.mockReturnValue(true);
  scored({}, vi.fn().mockResolvedValue({ rank: 1 }));
  const message = live();
  expect(message.closest('button')).toBeNull();
  expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
  for (let i = 0; i < 2; i++) {
    press('Copy result');
    expect(message.textContent).toBe('');
    await flush();
    expect(message.textContent).toBe('Copied');
    expect(message.querySelector('span').className).toBe('');
  }
  expect(writeText).toHaveBeenCalledTimes(2);
  expect(writeText).toHaveBeenCalledWith(shareText);
  act(() => vi.advanceTimersByTime(2500));
  expect(message.textContent).toBe('');
  press('Copy result');
  await flush();
  typeName('ACE');
  press('Post');
  await flush();
  act(() => vi.advanceTimersByTime(2500));
  expect(message.textContent).toBe('Posted as ACE · #1');
});

it.each([
  ['Copy result', {}],
  ['Copy result', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } }],
  ['Share', { share: () => Promise.reject(new Error('denied')) }],
  [
    'Share',
    {
      share: () => {
        throw new Error('denied');
      },
    },
  ],
])('offers selected text if %s is unavailable or fails', async (label, navigator) => {
  vi.stubGlobal('navigator', navigator);
  // A synchronous failure can precede the card's first passive effects.
  act(() => {
    scored();
    press(label);
  });
  await flush();
  const text = find('textarea');
  expect(text.readOnly).toBe(true);
  expect(text.value).toBe(shareText);
  expect(text.selectionStart).toBe(0);
  expect(text.selectionEnd).toBe(shareText.length);
  expect(live().textContent).toContain('Copy your result');
  expect(host.textContent).not.toContain('denied');
});

it('passes the result to the share sheet and stays quiet on cancellation', async () => {
  const share = vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError'));
  vi.stubGlobal('navigator', { share });
  scored();
  press('Share');
  expect(share).toHaveBeenCalledWith({ text: shareText });
  await flush();
  expect(find('textarea')).toBeNull();
  expect(live().textContent).toBe('');
});

function typeName(value) {
  const input = find('#dw-daily-name');
  input.value = value;
  act(() => input.dispatchEvent(new Event('input', { bubbles: true })));
  return input;
}

describe('Daily leaderboard', () => {
  beforeEach(() => isLeaderboardEnabled.mockReturnValue(true));

  it.each(['button', 'name field'])(
    'posts from the %s once, normalizes the name and preserves focus',
    async source => {
      localStorage.setItem(remembered, 'REMEMBERED');
      let finish;
      const submit = vi.fn(
        () =>
          new Promise(resolve => {
            finish = resolve;
          })
      );
      scored({}, submit);
      const field = find('input');
      expect(field.value).toBe('REMEMBERED');
      expect(field.maxLength).toBe(16);
      expect(find(`label[for="${field.id}"]`)).toBeTruthy();
      typeName('  big   ace ');
      const post = button('Post');
      const trigger = source === 'button' ? post : field;
      trigger.focus();
      if (trigger === post) click(post);
      else {
        const event = new Event('submit', { bubbles: true, cancelable: true });
        act(() => find('form').dispatchEvent(event));
        expect(event.defaultPrevented).toBe(true);
      }
      expect(post.textContent).toBe('Posting…');
      expect(post.getAttribute('aria-disabled')).toBe('true');
      expect(post.disabled).toBe(false);
      click(post);
      await act(async () => {
        finish({ rank: 4 });
      });
      expect(document.activeElement).toBe(trigger);
      expect(post.textContent).toBe('Posted as big ace · #4');
      expect(live().textContent).toBe(post.textContent);
      expect(live().querySelector('span').className).toBe('sr-only');
      expect(field.readOnly).toBe(true);
      expect(field.value).toBe('big ace');
      expect(localStorage.getItem(remembered)).toBe('big ace');
      click(post);
      expect(submit).toHaveBeenCalledExactlyOnceWith('  big   ace ');
    }
  );

  it('restores an existing submission without offering another post', () => {
    const record = { official: { submission: { name: 'ACE', rank: 4 } } };
    const actions = scored({ dailyResult: { ...dailyResult, record } });
    expect(find('input').readOnly).toBe(true);
    expect(find('input').value).toBe('ACE');
    press('Posted as ACE · #4');
    expect(actions.submitDailyScore).not.toHaveBeenCalled();
  });

  it('can still share and post in a browser that refuses storage', async () => {
    for (const method of ['getItem', 'setItem'])
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('denied');
      });
    scored(
      { dailyResult: { ...dailyResult, record: null, available: false } },
      vi.fn().mockResolvedValue({ rank: null })
    );
    expect(button('Copy result')).toBeTruthy();
    expect(find('input').value).toBe('');
    typeName('ACE');
    press('Post');
    await flush();
    expect(live().textContent).toBe('Posted as ACE');
  });

  it('explains a coded rejection, enables retry and keeps internal failures in the console', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const coded = Object.assign(new Error('That name is taken.'), { code: 'name_rejected' });
    const internal = new TypeError('subscriber.notify is not a function');
    const submit = vi
      .fn()
      .mockRejectedValueOnce(coded)
      .mockImplementationOnce(() => {
        throw internal;
      });
    scored({}, submit);
    press('Post');
    await flush();
    const field = find('input');
    expect(live().textContent).toBe(coded.message);
    expect(live().classList.contains('dw-daily-live-error')).toBe(true);
    expect(declaredOnce('results', '.dw-daily-live-error', 'color')).toBe('var(--ui-danger)');
    expect(field.readOnly).toBe(false);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe(live().id);
    expect(error).not.toHaveBeenCalled();
    press('Post');
    expect(live().textContent).toBe('Could not post your result.');
    expect(error).toHaveBeenCalledWith('[Daily Conquest] Submission failed:', internal);
    expect(button('Post')).toBeTruthy();
  });
});
