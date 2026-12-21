// @vitest-environment jsdom
/**
 * RulesModal tests
 *
 * Covers the "How to play" reference card: it only exists while the store says
 * so, every dismissal path (the close button, Got it, Escape, the backdrop)
 * reports one close, Escape is claimed so the quit confirm behind it stays
 * shut, Tab stays inside the card, and focus goes back to whatever opened it.
 */

import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { RulesModal, RULES_SECTIONS } from '../../src/ui/RulesModal.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { MAX_DICE } from '../../src/engine/constants.js';
import { attackOdds } from '../../src/game/attackOdds.js';
import { formatWinChance } from '../../src/game/attackPreview.js';
import { BOARD_HINTS_LABEL, ROLL_ON_RESELECT_LABEL } from '../../src/ui/SettingsPanel.jsx';

let container;
/** Stand-in for the HUD's RULES button — whatever had focus before the card. */
let opener;
/** Stand-in for a control still on screen after the opener has gone. */
let anchor;

function renderModal(overrides = {}) {
  const store = createGameStore(overrides);
  const onClose = vi.fn(() => store.setState({ rulesOpen: false }));

  container = document.createElement('div');
  document.body.appendChild(container);

  act(() => {
    render(h(RulesModal, { store, onClose }), container);
  });

  return { store, onClose };
}

const dialog = () => container.querySelector('[role="dialog"]');
const closeBtn = () => container.querySelector('button[aria-label="Close how to play"]');
const buttonByText = text =>
  Array.from(container.querySelectorAll('button')).find(b => b.textContent.trim() === text);
const scrollRegion = () => container.querySelector('.dw-rules-scroll');

/** Escape as the browser fires it: bubbling and cancelable. */
function pressEscape({ defaultPrevented = false } = {}) {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  if (defaultPrevented) event.preventDefault();
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

afterEach(() => {
  if (container) {
    act(() => render(null, container));
    if (container.parentNode) document.body.removeChild(container);
    container = null;
  }
  if (opener) {
    opener.remove();
    opener = null;
  }
  if (anchor) {
    anchor.remove();
    anchor = null;
  }
});

describe('RulesModal', () => {
  it('renders nothing until the store says the card is open', () => {
    const { store } = renderModal();
    expect(dialog()).toBeNull();

    act(() => store.setState({ rulesOpen: true }));
    expect(dialog()).toBeTruthy();
  });

  it('is a labelled modal dialog', () => {
    renderModal({ rulesOpen: true });

    const el = dialog();
    expect(el.getAttribute('aria-modal')).toBe('true');
    const heading = container.querySelector(`#${el.getAttribute('aria-labelledby')}`);
    expect(heading.textContent).toMatch(/how to play/i);
    /*
     * The card is a focus target itself: clicking its unfocusable chrome (the
     * title, a gap, the footer row) must land here rather than on <body>, where
     * the trap's keydown handler could not see the next Tab. The attribute, not
     * `el.tabIndex`: jsdom reports -1 for any div, so reading the property would
     * pass with no tabindex at all.
     */
    expect(el.getAttribute('tabindex')).toBe('-1');
    // The scroll region is a named landmark, or its aria-label is exposed to
    // nobody and the tab stop announces as nothing.
    expect(scrollRegion().getAttribute('role')).toBe('region');
  });

  it('shows every section, each with a figure', () => {
    renderModal({ rulesOpen: true });

    const sections = container.querySelectorAll('.dw-rules-sec');
    expect(sections.length).toBe(RULES_SECTIONS.length);
    for (const section of sections) {
      const figure = section.querySelector('svg');
      expect(figure).toBeTruthy();
      expect(figure.getAttribute('aria-hidden')).toBe('true');
      expect(figure.getAttribute('focusable')).toBe('false');
    }
    // The engine's own numbers, not the docs': ties, the 8-dice cap, the cap on
    // long games. A copy edit that drops one of these should fail here.
    expect(container.textContent).toMatch(/ties go to the defender/i);
    expect(container.textContent).toMatch(new RegExp(`${MAX_DICE} dice at most`, 'i'));
    expect(container.textContent).toMatch(/turn limit/i);
    /*
     * The card sends the player to a specific Settings row by name, so it has
     * to be the name that row actually carries — both sides read the same
     * exported constant, and this pins that the card still spells it out.
     */
    expect(container.textContent).toMatch(new RegExp(BOARD_HINTS_LABEL));
  });

  it('teaches previewing, comparing and confirming an attack in order', () => {
    renderModal({ rulesOpen: true });
    const attack = RULES_SECTIONS.find(section => section.id === 'attack');
    expect(attack.body).toMatch(/at least 2 dice.*adjacent enemy/i);
    expect(attack.body).toMatch(/preview below the board.*win chance.*dice at turn end/i);
    expect(attack.body).toMatch(
      /compare targets.*select the same target again or choose Roll dice/i
    );
    expect(attack.body).toContain(ROLL_ON_RESELECT_LABEL);
    expect(container.textContent).toContain(attack.body);
    expect(container.textContent).not.toMatch(/two clicks to attack/i);
  });

  it('gives the same fair and Custom win chances as the live preview', () => {
    renderModal({ rulesOpen: true });
    const text = container.textContent;
    expect(text).toMatch(/Custom.*Your luck.*one die for Lucky.*two for Very lucky/i);
    expect(text).toMatch(/attack and defense.*drop that many of your lowest rolls/i);
    expect(text).toContain('3 dice against 2');
    const [fair, lucky, veryLucky] = [0, 1, 2].map(level =>
      formatWinChance(attackOdds(3, 2, level, 0))
    );
    expect(text).toContain(`${fair} with fair dice`);
    expect(text).toContain(`${lucky} with Lucky`);
    expect(text).toContain(`${veryLucky} with Very lucky`);
    const attack = container.querySelectorAll('.dw-rules-sec')[1];
    expect(attack.querySelector('svg').textContent).toContain(fair);
    expect(text).toContain('move all but one die into the captured territory');
    expect(text).toContain('stack drops to one die');
  });

  it('explains the board key, group inspection, stock and cancelling a preview', () => {
    renderModal({ rulesOpen: true });
    const text = container.textContent;
    expect(text).toMatch(/both stacks.*four in each.*number gives the total.*Dice style/);
    expect(text).toMatch(/Board hints.*dotted outlines.*stacks and targets/);
    expect(text).toMatch(/Show connections.*solid lines.*existing links.*dashed lines.*capture/);
    expect(text).toMatch(/End turn.*one die per territory.*largest connected group/);
    expect(text).toContain('Select Largest group to highlight it');
    expect(text).toContain('Open Turn order to compare every player’s Land and Stock');
    expect(text).toContain('Extras wait in Stock');
    expect(text).toMatch(/Clear.*Escape.*water.*cancel your selection/);
    expect(text).toMatch(/Largest group view.*restores any preview/);
  });

  it('tells a keyboard player how to preview, reach Roll dice and End turn (#201)', () => {
    renderModal({ rulesOpen: true });

    const tips = RULES_SECTIONS.find(section => section.id === 'tips');
    const keyboardTip = tips.bullets.find(bullet => /Keyboard/.test(bullet));
    expect(keyboardTip).toBeTruthy();
    expect(keyboardTip).toMatch(/Tab.*territories.*arrow keys/);
    expect(keyboardTip).toContain('Enter or Space');
    expect(keyboardTip).toMatch(/Tab from a previewed target to Roll dice/);
    expect(keyboardTip).toMatch(/End turn/);
    // The one-key shortcut, as its own word rather than any letter E in the line.
    expect(keyboardTip).toMatch(/\bE\b/);
    expect(container.textContent).toContain('Press E for End turn');

    // The key instructions live together in Tips.
    const attack = RULES_SECTIONS.find(section => section.id === 'attack');
    expect(attack.body).not.toMatch(/Tab|keyboard/i);
  });

  it('closes from the close button', () => {
    const { onClose } = renderModal({ rulesOpen: true });

    act(() => closeBtn().click());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it('closes from Got it', () => {
    const { onClose } = renderModal({ rulesOpen: true });

    act(() => buttonByText('Got it').click());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it('closes on a backdrop click but not on a click inside the card', () => {
    const { onClose } = renderModal({ rulesOpen: true });

    act(() => dialog().click());
    expect(onClose).not.toHaveBeenCalled();

    act(() => dialog().parentNode.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape and claims the key so nothing else acts on it', () => {
    const { onClose } = renderModal({ rulesOpen: true });

    const event = pressEscape();

    expect(onClose).toHaveBeenCalledTimes(1);
    // QuitConfirm's handler is on `window` too and skips a claimed Escape.
    expect(event.defaultPrevented).toBe(true);
    expect(dialog()).toBeNull();
  });

  it('leaves Escape alone while closed — the quit confirm still owns it', () => {
    const { onClose } = renderModal();

    const event = pressEscape();

    expect(onClose).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('ignores an Escape another handler already claimed', () => {
    const { onClose } = renderModal({ rulesOpen: true });

    // KeyboardController cancels a half-made attack this way (#181).
    pressEscape({ defaultPrevented: true });

    expect(onClose).not.toHaveBeenCalled();
    expect(dialog()).toBeTruthy();
  });

  it('focuses the scroll region on open and hands focus back on close', () => {
    opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const { store } = renderModal();
    act(() => store.setState({ rulesOpen: true }));
    expect(document.activeElement).toBe(scrollRegion());

    act(() => store.setState({ rulesOpen: false }));
    expect(document.activeElement).toBe(opener);
  });

  it('falls back to a control still on screen when the opener has gone', () => {
    // The game-over screen replaced the HUD while the card was up, so the
    // button that opened it no longer exists to hand focus back to.
    anchor = document.createElement('button');
    anchor.textContent = 'HOME';
    document.body.appendChild(anchor);

    opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const { store } = renderModal();
    act(() => store.setState({ rulesOpen: true }));
    opener.remove();
    opener = null;

    expect(() => act(() => store.setState({ rulesOpen: false }))).not.toThrow();
    // Not <body>: a keyboard user is left on something they can act on.
    expect(document.activeElement).toBe(anchor);
  });

  it('stops answering Escape once it has closed', () => {
    const { onClose } = renderModal({ rulesOpen: true });

    pressEscape();
    pressEscape();

    // A listener left registered would report a second close to the controller.
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps Tab inside the card', () => {
    renderModal({ rulesOpen: true });

    const tab = (shiftKey = false) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.activeElement.dispatchEvent(event);
      });
      return event;
    };

    /*
     * jsdom never moves focus on Tab, so the focus assertions alone can't see a
     * lost preventDefault(): assert the cancellation too, or a real browser
     * would move focus again and hop straight out of the card.
     */
    const stops = [closeBtn(), scrollRegion(), buttonByText('Got it')];
    expect(document.activeElement).toBe(stops[1]);
    expect(tab().defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(stops[2]);
    tab();
    // Wraps round to the first stop rather than escaping to the page.
    expect(document.activeElement).toBe(stops[0]);
    expect(tab(true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(stops[2]);
    tab(true);
    expect(document.activeElement).toBe(stops[1]);

    // Pressing a heading or the card's padding can move focus to the dialog itself.
    dialog().focus();
    tab();
    expect(document.activeElement).toBe(stops[0]);
    dialog().focus();
    tab(true);
    expect(document.activeElement).toBe(stops[2]);
  });

  it('drops the entrance animation when reduced motion is on', () => {
    renderModal({ rulesOpen: true, preferences: { reducedMotion: 'on' } });
    expect(dialog().className).not.toContain('tt-popup-anim');
  });

  it('plays the entrance otherwise', () => {
    renderModal({ rulesOpen: true, preferences: { reducedMotion: 'system' } });
    expect(dialog().className).toContain('tt-popup-anim');
  });
});
