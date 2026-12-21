// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { ErrorBoundary } from '../../src/ui/ErrorBoundary.jsx';
import { App } from '../../src/ui/App.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { click, uiHost } from './fixtures.js';

vi.mock('../../src/ui/BotCompetition.jsx', () => {
  throw new Error('Failed to fetch dynamically imported module: /assets/BotCompetition-a1b2.js');
});

const host = uiHost();
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('recovers from a transient render error even if its cause is cyclic', () => {
  const failure = new Error('transient');
  failure.cause = failure;
  let failed = true;
  function Child() {
    if (failed) throw failure;
    return 'recovered';
  }
  act(() => render(h(ErrorBoundary, null, h(Child)), host));
  const button = host.querySelector('[role=alert] button');
  expect(button.textContent).toBe('Try again');
  failed = false;
  click(button);
  expect(host.textContent).toBe('recovered');
});

it.each([
  new Error('wrapped', { cause: 'Importing a module script failed.' }),
  Object.assign(new Error('missing'), { name: 'ChunkLoadError' }),
])('reloads for wrapped and named chunk errors', error => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  function Child() {
    throw error;
  }
  act(() => render(h(ErrorBoundary, null, h(Child)), host));
  click(host.querySelector('[role=alert] button'));
  expect(reload).toHaveBeenCalledOnce();
});

it('offers reload for a cached chunk failure and keeps navigation usable', async () => {
  const store = createGameStore({ screen: 'arena' });
  const controller = { goToTitle: () => store.setState({ screen: 'title' }) };
  act(() => render(h(App, { store, controller }), host));
  expect(host.textContent).toContain('Loading');
  expect(host.querySelector('h1')).toBeNull();
  await vi.waitFor(() => expect(host.textContent).toContain('Reload'), { timeout: 5000 });
  expect(host.textContent).not.toContain('Try again');
  click(host.querySelector('nav[aria-label="Game screens"] button'));
  expect(host.textContent).not.toContain('Reload');
  expect(host.textContent).toContain('Preview map');
});
