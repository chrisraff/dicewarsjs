import { render } from 'preact';
import { act } from 'preact/test-utils';

// Call at suite scope. Focus and keyboard events require an attached tree.
export function uiHost() {
  const host = document.createElement('div');
  beforeEach(() => {
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });
  return host;
}

export const click = element => act(() => element.click());
export function press(key, options) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
  act(() => document.activeElement.dispatchEvent(event));
  return event;
}

// Dense area array, including the engine's unused sentinel at index 0.
// Territory 1 can attack 2. Territory 3 belongs to the human but has one die.
export function makeGameState(overrides = {}) {
  return {
    phase: 'playing',
    turnOrder: [0, 1],
    currentPlayerIndex: 0,
    winner: null,
    history: [],
    areas: [
      { size: 0, owner: -1, dice: 0, neighborAreaIds: [] },
      { size: 5, owner: 0, dice: 3, neighborAreaIds: [2, 3], centerCell: 10 },
      { size: 5, owner: 1, dice: 2, neighborAreaIds: [1, 3], centerCell: 20 },
      { size: 5, owner: 0, dice: 1, neighborAreaIds: [1, 2], centerCell: 30 },
    ],
    players: [
      { id: 0, territoryCount: 2, largestGroup: 2, stock: 0, eliminated: false },
      { id: 1, territoryCount: 1, largestGroup: 1, stock: 0, eliminated: false },
    ],
    ...overrides,
  };
}
