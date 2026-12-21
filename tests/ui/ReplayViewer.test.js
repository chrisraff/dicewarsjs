// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { ReplayViewer } from '../../src/ui/ReplayViewer.jsx';
import {
  createReplayFromActions,
  replayToState,
  serializeReplay,
} from '../../src/arena/replayFormat.js';
import { SeatBadge } from '../../src/ui/tabletopIcons.jsx';
import { COLORBLIND_PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import leaderboard from '../fixtures/replays/leaderboard-replay-v1.json';
import { mockDialogs } from '../helpers/dialog.js';

mockDialogs();

const replay = createReplayFromActions(
  Array.from({ length: 4 }, () => ({ type: 'END_TURN' })),
  { seed: 17, playerCount: 2 },
  { bots: ['Blitz', 'Σ'], turnCount: 4 }
);
let host;

function mount(props) {
  act(() => render(h(ReplayViewer, { replay, onBack: vi.fn(), ...props }), host));
}

function button(name) {
  return [...host.querySelectorAll('button')].find(
    b => (b.getAttribute('aria-label') || b.textContent.trim()) === name
  );
}

function click(name) {
  act(() => button(name).click());
}

const slider = () => host.querySelector('[type="range"]');
const tick = ms => act(() => vi.advanceTimersByTime(ms));

function seek(index) {
  act(() => {
    slider().value = index;
    slider().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => render(null, host));
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ReplayViewer', () => {
  it('uses the actual map slot in the overlay and reconstructs the board in either direction', () => {
    const boardRef = vi.fn();
    const onStateChange = vi.fn();
    const props = {
      overlay: true,
      boardRef,
      onStateChange,
      replay: leaderboard,
      settings: h('button', null, 'Settings'),
    };
    mount(props);
    const slot = host.querySelector('.replay-map');
    expect(slot).toBeTruthy();
    expect(boardRef).toHaveBeenLastCalledWith(slot);
    expect(host.querySelector('header').contains(button('Settings'))).toBe(true);
    expect(document.activeElement).toBe(button('Play'));
    expect(button('Previous action').disabled).toBe(true);

    const frame = () => onStateChange.mock.lastCall[0];
    const grid = frame().grid;
    seek(50);
    click('Next action');
    expect(frame().areas).toEqual(replayToState(leaderboard, 51).areas);
    expect(frame().grid).toBe(grid);
    click('Previous action');
    expect(frame().areas).toEqual(replayToState(leaderboard, 50).areas);
    expect(frame().history).toHaveLength(0);
    seek(3);
    expect(frame().areas).toEqual(replayToState(leaderboard, 3).areas);
    expect(frame().grid).toBe(grid);
    click('Restart');
    expect(frame().history).toHaveLength(0);
    expect(button('Restart').disabled).toBe(true);

    click('Next action');
    click('Play');
    mount({ ...props, replay });
    tick(500);
    expect(frame().config.seed).toBe(17);
    expect(frame().history).toHaveLength(0);
    expect(slider().value).toBe('0');
    act(() => render(null, host));
    expect(boardRef).toHaveBeenLastCalledWith(null);
  });

  it('seeks back from the last action without replaying the whole game or retaining its history', () => {
    const onStateChange = vi.fn();
    mount({ onStateChange, replay: leaderboard });
    seek(leaderboard.actions.length);
    const final = onStateChange.mock.lastCall[0];
    expect(final.winner).toBe(leaderboard.metadata.winner);
    expect(final.history).toHaveLength(0);
    const step = leaderboard.actions.length - 1;
    const read = vi.spyOn(leaderboard.actions, 'slice');
    click('Previous action');
    expect(read).toHaveBeenCalledWith(Math.floor(step / 50) * 50, step);
    read.mockRestore();
    const previous = onStateChange.mock.lastCall[0];
    expect(previous.history).toHaveLength(0);
    expect(previous.areas).toEqual(replayToState(leaderboard, step).areas);
  });

  it('pauses on manual seeks, changes speed mid-play and plays again after the final action', () => {
    const boardRef = vi.fn();
    mount({ boardRef });
    expect(boardRef).not.toHaveBeenCalled();
    expect(button('1x').getAttribute('aria-pressed')).toBe('true');
    click('Play');
    tick(499);
    expect(slider().value).toBe('0');
    tick(1);
    expect(slider().value).toBe('1');
    click('4x');
    expect(button('4x').getAttribute('aria-pressed')).toBe('true');
    tick(125);
    expect(slider().value).toBe('2');
    seek(1);
    tick(500);
    expect(slider().value).toBe('1');
    click('Play');
    tick(375);
    expect(slider().getAttribute('aria-valuetext')).toBe('Action 4 of 4');
    expect(button('Next action').disabled).toBe(true);
    click('Replay');
    expect(slider().value).toBe('0');
    tick(125);
    click('Pause');
    tick(1000);
    expect(slider().value).toBe('1');
  });

  it('shows every seat of a ten-player replay and keeps Escape within the player dialog', () => {
    const onBack = vi.fn();
    mount({ replay: leaderboard, colorBlind: true, onBack });
    const summary = host.querySelector('[aria-haspopup="dialog"]');
    expect(summary.textContent).toContain('Conqueror won');
    expect(summary.textContent).toContain('10 players');
    click('Play');
    act(() => summary.click());
    tick(1000);
    expect(slider().value).toBe('0');
    const dialog = host.querySelector('dialog[open]');
    const rows = dialog.querySelectorAll('li');
    expect(rows).toHaveLength(10);
    expect(rows[0].textContent).toContain('Winner');
    rows.forEach((row, id) => {
      expect(row.textContent).toContain(leaderboard.metadata.bots[id]);
      expect(row.querySelector('.tt-badge').style.getPropertyValue('--seat')).toBe(
        COLORBLIND_PLAYER_COLORS_CSS[id % COLORBLIND_PLAYER_COLORS_CSS.length]
      );
      expect(row.querySelector('path').getAttribute('d')).toBeTruthy();
    });

    const escape = () => new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    window.dispatchEvent(escape());
    act(() => dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(host.querySelector('dialog')).toBeNull();
    const handled = escape();
    handled.preventDefault();
    window.dispatchEvent(handled);
    expect(onBack).not.toHaveBeenCalled();
    window.dispatchEvent(escape());
    expect(onBack).toHaveBeenCalledTimes(1);
    click('Back');
    expect(onBack).toHaveBeenCalledTimes(2);
    act(() => render(null, host));
    window.dispatchEvent(escape());
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('keeps the competition symbols when a subset of bots plays in different seats', () => {
    const metadata = {
      ...replay.metadata,
      bots: ['Adaptive', 'Default'],
      winner: 0,
      competition: true,
    };
    mount({ replay: { ...replay, metadata }, colorBlind: true });
    const reference = document.createElement('div');
    act(() => render([h(SeatBadge, { id: 5 }), h(SeatBadge, { id: 6 })], reference));
    const paths = [...reference.querySelectorAll('path')].map(path => path.getAttribute('d'));
    const winner = host.querySelector('.replay-summary .tt-badge');
    expect(winner.querySelector('path').getAttribute('d')).toBe(paths[0]);
    act(() => host.querySelector('.replay-summary').click());
    const seats = [...host.querySelectorAll('.replay-players .tt-badge')];
    expect(seats).toHaveLength(2);
    seats.forEach((seat, id) => {
      expect(seat.style.getPropertyValue('--seat')).toBe(COLORBLIND_PLAYER_COLORS_CSS[id]);
      expect(seat.querySelector('path').getAttribute('d')).toBe(paths[id]);
    });
    act(() => render(null, reference));
  });

  it('keeps Back reachable when a replay starts and ends at the initial position', () => {
    mount({ replay: createReplayFromActions([], { seed: 7, playerCount: 2 }) });
    expect(document.activeElement).toBe(button('Back'));
    expect(button('Play').disabled).toBe(true);
    expect(slider().disabled).toBe(true);
    act(() => host.querySelector('[aria-haspopup="dialog"]').click());
    expect(host.querySelector('dialog').textContent).toContain('Player 2');
  });

  it('stops on a broken action and clears the error after returning to a valid frame', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mount({
      replay: { ...replay, actions: [{ type: 'UNKNOWN' }, ...replay.actions] },
      onStateChange: vi.fn(),
    });
    click('Play');
    tick(500);
    tick(500);
    expect(slider().value).toBe('1');
    expect(host.querySelector('[role="alert"]').textContent).toContain('action 1');
    click('Restart');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  const replayLink = () =>
    `${window.location.origin}${window.location.pathname}#replay=${serializeReplay(replay)}`;
  const linkField = () => host.querySelector('input.replay-link');
  // The failure label carries a visually hidden pointer to the field.
  const failed = () => button('Copy failed Copy the link from the text box.');
  // The clipboard answers, and the message is set, a few microtasks later.
  const press = el =>
    act(async () => {
      el.click();
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });

  it('copies a replay URL and clears the confirmation', async () => {
    const writeText = vi.fn().mockResolvedValue();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    mount();
    await press(button('Copy link'));
    expect(writeText).toHaveBeenCalledWith(replayLink());
    expect(button('Copied!')).toBeTruthy();
    expect(linkField()).toBeNull();
    tick(3000);
    expect(button('Copy link')).toBeTruthy();
  });

  /* No clipboard (an insecure context, a webview) must not mean no way to
     share: the link itself is offered in a readonly field, focused and
     selected for a manual copy. */
  it('reveals the link, selected, when there is no clipboard', async () => {
    vi.stubGlobal('navigator', {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mount();
    expect(linkField()).toBeNull();
    await press(button('Copy link'));

    const field = linkField();
    expect(field.value).toBe(replayLink());
    expect(field.readOnly).toBe(true);
    expect(field.getAttribute('aria-label')).toBe('Replay link, ready to copy');
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, replayLink().length]);
    expect(failed()).toBeTruthy();
    expect(error).toHaveBeenCalledWith('[ReplayViewer] Share failed:', expect.any(Error));

    // The message times out; the field stays for as long as it is needed.
    tick(3000);
    expect(button('Copy link')).toBeTruthy();
    expect(linkField()).toBe(field);
  });

  it('reveals the link the same way when writeText rejects or throws', async () => {
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error('Denied'))
      .mockImplementationOnce(() => {
        throw new Error('No activation');
      });
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mount();
    await press(button('Copy link'));

    const field = linkField();
    expect(writeText).toHaveBeenCalledWith(replayLink());
    expect(field.value).toBe(replayLink());
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, replayLink().length]);
    expect(failed()).toBeTruthy();
    expect(error).toHaveBeenLastCalledWith('[ReplayViewer] Share failed:', new Error('Denied'));

    // A second failure, now synchronous, selects the link again and says so again.
    act(() => failed().focus());
    field.setSelectionRange(0, 0);
    await press(failed());
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(field);
    expect(field.selectionEnd).toBe(replayLink().length);
    expect(failed()).toBeTruthy();
    expect(error).toHaveBeenLastCalledWith(
      '[ReplayViewer] Share failed:',
      new Error('No activation')
    );
  });

  it('still says a replay is too long to link, without a field or a copy', async () => {
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const long = {
      ...replay,
      actions: Array.from({ length: 10001 }, () => ({ type: 'END_TURN' })),
    };
    mount({ replay: long });
    await press(button('Copy link'));
    expect(button('Too long to link')).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
    expect(linkField()).toBeNull();
  });
});
