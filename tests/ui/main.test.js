// @vitest-environment jsdom
import '../renderer/mockApplication.js';
import { act } from 'preact/test-utils';
import { GameRenderer } from '../../src/renderer/GameRenderer.js';
import { THEMES } from '../../src/renderer/themes.js';
import { stubCanvas } from '../renderer/fixtures.js';
import { click, uiHost } from './fixtures.js';

vi.mock('../../src/audio/SoundManager.js', () => ({
  createSoundManager: () => ({ play() {} }),
}));

const host = uiHost();
const find = selector => host.querySelector(selector);
const button = (name, scope = host) =>
  [...scope.querySelectorAll('button')].find(
    b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === name
  );
const set = (label, choice) => click(button(choice, find(`[role="group"][aria-label="${label}"]`)));

it('starts from the real entry point and keeps the HUD and canvas in sync through a roll and quit', async () => {
  host.id = 'app';
  const canvas = document.createElement('canvas');
  canvas.id = 'pixi-canvas';
  document.body.prepend(canvas);
  stubCanvas();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 840, 680)
  );
  vi.spyOn(Math, 'random').mockReturnValue(4.1 / 0xffffffff); // Seed 4 opens with 2 → 4 available.
  const init = vi.spyOn(GameRenderer.prototype, 'init');
  localStorage.setItem(
    'dicewars_prefs',
    JSON.stringify({
      theme: 'light',
      diceDisplayMode: 'number',
      boardHints: 'off',
      reducedMotion: 'on',
    })
  );
  await act(async () => {
    await import('../../src/main.jsx');
  });
  await vi.waitFor(() => expect(button('Preview map')).toBeTruthy());
  const [renderer] = init.mock.contexts;
  const { hexGrid } = renderer;
  expect(canvas.style.display).toBe('none');
  expect(hexGrid._theme).toBe(THEMES.light);
  click(button('Play with 2 players'));
  click(button('Preview map'));
  await vi.waitFor(() => expect(button('Play')).toBeTruthy());
  expect(canvas.style.display).toBe('block');
  expect(renderer._viewport).toBe(find('.dw-preview-map'));
  click(button('Play'));
  const slot = find('.tt-map');
  expect(renderer._viewport).toBe(slot);
  const resize = vi.spyOn(renderer, 'setBoardViewport');
  expect(hexGrid._candidateIds).toHaveLength(0);

  click(button('Settings'));
  set('Board hints', 'On');
  set('Theme', 'Dark');
  expect(hexGrid._candidateIds).toContain(2);
  expect(hexGrid._theme).toBe(THEMES.dark);
  expect(document.documentElement.style.getPropertyValue('--ui-text')).toBe(THEMES.dark.uiText);
  function tap(id) {
    const { x, y } = hexGrid.container.toGlobal(hexGrid.centers[id]);
    act(() =>
      canvas.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: y }))
    );
  }
  tap(2);
  tap(4);
  expect(button('Roll dice')).toBeTruthy();
  expect(resize).not.toHaveBeenCalled();
  click(button('Settings'));
  set('Show connections', 'Off');
  expect(hexGrid._showConnections).toBe(false);
  tap(4); // The press closing Settings must not roll.
  expect(button('Roll dice')).toBeTruthy();
  tap(4);
  expect(renderer._rollViewport).toBeTruthy();
  expect(renderer._rollViewport).toBe(find('.tt-roll-zone'));
  await act(async () => {
    for (let i = 0; i < 50; i++) renderer.app.ticker.advance();
  });
  expect(button('Roll dice')).toBeUndefined();
  const logo = button('Dice Wars, return home');
  expect(logo.getAttribute('aria-haspopup')).toBe('dialog');
  logo.focus();
  click(logo.querySelector('.tt-logo'));
  expect(document.activeElement).toBe(button('Keep playing'));
  click(button('Keep playing'));
  expect(document.activeElement).toBe(logo);
  expect(renderer._viewport).toBe(slot);
  click(logo);
  click(button('Quit'));
  expect(document.activeElement).toBe(button('Preview map'));
  expect(canvas.style.display).toBe('none');
  expect(renderer._viewport).toBeNull();
  expect(renderer._rollViewport).toBeNull();
  renderer.destroy();
  vi.restoreAllMocks();
});
