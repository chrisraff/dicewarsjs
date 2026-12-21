// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { RulesModal } from '../../src/ui/RulesModal.jsx';
import { QuitConfirm } from '../../src/ui/QuitConfirm.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { MAX_DICE } from '../../src/engine/constants.js';
import { attackOdds } from '../../src/game/attackOdds.js';
import { formatWinChance } from '../../src/game/attackPreview.js';
import { BOARD_HINTS_LABEL, ROLL_ON_RESELECT_LABEL } from '../../src/ui/SettingsPanel.jsx';
import { click, press, uiHost } from './fixtures.js';

const host = uiHost();
const dialog = () => host.querySelector('[role="dialog"]');
const find = selector => host.querySelector(selector);

function mount(kind = 'rules') {
  const rules = kind === 'rules';
  const key = rules ? 'rulesOpen' : 'quitConfirmOpen';
  const store = createGameStore({ [key]: true });
  const close = vi.fn(() => store.setState({ [key]: false }));
  const props = rules
    ? { store, onClose: close }
    : { store, onCancel: close, onConfirm: vi.fn(), onOpen: vi.fn() };
  act(() => render(h(rules ? RulesModal : QuitConfirm, props), host));
  return { store, close };
}

it.each(['rules', 'quit'])('labels %s and keeps Tab inside in both directions', kind => {
  const { store, close } = mount(kind);
  const card = dialog();
  expect(card.getAttribute('aria-modal')).toBe('true');
  expect(card.getAttribute('tabindex')).toBe('-1');
  const heading = document.getElementById(card.getAttribute('aria-labelledby'));
  const stops = [...card.querySelectorAll('button, [tabindex="0"]')];
  if (kind === 'rules') {
    expect(heading.textContent).toBe('How to play');
    expect(stops).toHaveLength(3);
    expect(stops[1].getAttribute('role')).toBe('region');
    expect(document.activeElement).toBe(stops[1]);
  } else {
    expect(heading.textContent).toContain('Abandon this game');
    expect(document.getElementById(card.getAttribute('aria-describedby')).textContent).toContain(
      'discarded'
    );
    expect(stops.map(el => el.textContent)).toEqual(['Keep playing', 'Quit']);
    expect(document.activeElement).toBe(stops[0]);
  }

  // jsdom has no native Tab action, so also verify cancellation on every hop.
  // Clicking non-interactive chrome can put focus on the card itself.
  for (const shiftKey of [false, true]) {
    card.focus();
    const cycle = shiftKey ? [...stops].reverse() : stops;
    for (const stop of [...cycle, cycle[0]]) {
      expect(press('Tab', { shiftKey }).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(stop);
    }
  }
  expect(card.className).toContain('tt-popup-anim');
  act(() => store.setState({ preferences: { reducedMotion: 'on' } }));
  expect(card.className).not.toContain('tt-popup-anim');
  click(card);
  expect(close).not.toHaveBeenCalled();
  click(card.parentNode);
  expect(close).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
});

it('defers Quit to the Rules flag even before a Rules handler mounts', () => {
  const { store, close } = mount('quit');
  act(() => store.setState({ rulesOpen: true }));
  press('Escape');
  expect(close).not.toHaveBeenCalled();
});

it('restores a surviving control when the Rules opener disappeared', () => {
  const anchor = document.createElement('button');
  const opener = document.createElement('button');
  host.append(anchor, opener);
  opener.focus();
  const { close } = mount();
  opener.remove();
  click(find('.dw-rules-card .tt-gold'));
  expect(close).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(anchor);
  anchor.remove();
  expect(press('Escape').defaultPrevented).toBe(false);
});

it('explains the same win chances, settings and keyboard actions as the board', () => {
  mount();
  const sections = host.querySelectorAll('.dw-rules-sec');
  expect(sections).toHaveLength(5);
  for (const section of sections) {
    expect(section.querySelector('svg[aria-hidden="true"][focusable="false"]')).toBeTruthy();
  }
  const text = dialog().textContent;
  expect(text).toMatch(/ties go to the defender/i);
  expect(text).toContain(`${MAX_DICE} dice at most`);
  expect(text).toContain(BOARD_HINTS_LABEL);
  expect(text).toContain(ROLL_ON_RESELECT_LABEL);
  expect(text).toMatch(/compare targets.*select the same target again or choose Roll dice/i);
  expect(text).toMatch(/one die per territory.*largest connected group/i);
  expect(text).toMatch(/Tab from a previewed target to Roll dice.*Press E for End turn/);
  expect(text).toMatch(/Largest group view.*restores any preview/);
  const [fair, lucky, veryLucky] = [0, 1, 2].map(level =>
    formatWinChance(attackOdds(3, 2, level, 0))
  );
  expect(text).toContain(`${fair} with fair dice`);
  expect(text).toContain(`${lucky} with Lucky`);
  expect(text).toContain(`${veryLucky} with Very lucky`);
  expect(sections[1].querySelector('svg').textContent).toContain(fair);
});
