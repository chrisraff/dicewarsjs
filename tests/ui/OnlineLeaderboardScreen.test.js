// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { OnlineLeaderboardScreen } from '../../src/ui/OnlineLeaderboardScreen.jsx';
import recording from '../fixtures/replays/leaderboard-replay-v1.json';
import { accessibleName, spokenWords, visibleText } from '../helpers/labelInName.js';
import { click, uiHost } from './fixtures.js';
import { json, leaderboard } from './hubFixtures.js';

const host = uiHost();
const watch = () => host.querySelector('.lb-matches button');
const onViewReplay = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(leaderboard)));
  onViewReplay.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount() {
  act(() => render(h(OnlineLeaderboardScreen, { onViewReplay }), host));
  expect(host.textContent).toContain('Loading');
  return vi.waitFor(() => expect(host.textContent).not.toContain('Loading'), { interval: 5 });
}

function expectAction(word) {
  expect(spokenWords(visibleText(watch()))).toBe(spokenWords(word));
  expect(accessibleName(watch())).toBe(`${word} match 1`);
  expect(watch().disabled).toBe(word === 'Loading…');
}

it('retries after an HTTP failure, showing the standings and notable matches', async () => {
  fetch.mockResolvedValueOnce({ ok: false, status: 503 });
  await mount();
  expect(host.textContent).toContain('Could not load leaderboard: HTTP 503');
  click(host.querySelector('button'));
  await vi.waitFor(() => expect(host.textContent).toContain('3 tournaments'));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledWith('data/leaderboard.json', { signal: expect.any(AbortSignal) });
  expect(host.textContent).toContain('420 games');
  expect(host.textContent).toContain('Conqueror');
  expect(host.textContent).toContain('42 turns');
  expect(host.textContent).not.toContain('Excluded this run');
  expectAction('Watch');
});

it('distinguishes a first run from a tournament without eligible bots', async () => {
  fetch.mockResolvedValueOnce(json({ updatedAt: null, tournamentCount: 0, bots: [], flagged: [] }));
  await mount();
  expect(host.textContent).toContain('No tournament results yet');
  expect(host.textContent).toContain('first run');
  expect(host.textContent).not.toContain('Excluded this run');
});

it.each([
  ['30 error turns', leaderboard.bots, { errors: 30 }, 'Blitz'],
  ['12 invalid moves', [], { invalidMoves: 12 }, 'No ranked bots this run'],
])('explains exclusions for %s', async (badge, bots, reasons, standings) => {
  const flagged = [{ name: 'Broken', errors: 0, invalidMoves: 0, maxMovesHit: 0, ...reasons }];
  fetch.mockResolvedValueOnce(json({ ...leaderboard, bots, flagged }));
  await mount();
  expect(host.textContent).toContain(standings);
  expect(host.textContent).toContain('Excluded this run');
  expect(host.querySelector('.lb-flag').textContent).toBe(`Broken (⚠ ${badge})`);
});

it('disables Watch until the replay loads and returns its button for focus restoration', async () => {
  await mount();
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  const button = watch();
  click(button);
  expectAction('Loading…');
  expect(fetch).toHaveBeenCalledWith('data/replays/match-1.json', {
    signal: expect.any(AbortSignal),
  });
  expect(onViewReplay).not.toHaveBeenCalled();
  pending.resolve(json(recording));
  await vi.waitFor(() => expect(onViewReplay).toHaveBeenCalledWith(recording, button));
  expectAction('Watch');
});

it('aborts on unmount and ignores even a successful late replay', async () => {
  await mount();
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  click(watch());
  const { signal } = fetch.mock.lastCall[1];
  act(() => render(null, host));
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(json(recording)));
  expect(onViewReplay).not.toHaveBeenCalled();
});

it('keeps the standings available through network and validation failures', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await mount();
  for (const [response, reason] of [
    [{ ok: false, status: 404 }, 'HTTP 404'],
    [json({ version: 1 }), 'Invalid or unsupported'],
  ]) {
    fetch.mockResolvedValueOnce(response);
    click(watch());
    await vi.waitFor(() =>
      expect(host.querySelector('[role=alert]')?.textContent).toContain(reason)
    );
    expect(warn).toHaveBeenLastCalledWith(
      '[Leaderboard] Could not load replay:',
      expect.objectContaining({ message: expect.stringContaining(reason) })
    );
    expect(onViewReplay).not.toHaveBeenCalled();
    expect(host.querySelector('table')).toBeTruthy();
  }
  fetch.mockResolvedValueOnce(json(recording));
  click(watch());
  await vi.waitFor(() => expect(onViewReplay).toHaveBeenCalledOnce());
  expect(host.querySelector('[role=alert]')).toBeNull();
});

it('propagates navigation failures separately from load failures', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await mount();
  const failure = new Error('Navigation failed');
  onViewReplay.mockImplementationOnce(() => {
    throw failure;
  });
  fetch.mockResolvedValueOnce(json(recording));
  const rejected = vi.fn();
  process.on('unhandledRejection', rejected);
  try {
    click(watch());
    await vi.waitFor(() => expect(rejected.mock.calls[0]?.[0]).toBe(failure));
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expectAction('Watch');
  } finally {
    process.off('unhandledRejection', rejected);
  }
});
