import { createBotState } from './botState.js';

// Only this adapter tags functions for runAI. Build the view outside the
// bot error handler so a broken engine state still reaches the caller.
export function adaptModernBot(modernFn, name) {
  const botName = name || modernFn.botName || modernFn.name || 'modern_bot';

  function wrapped(state) {
    const seat = state.turnOrder[state.currentPlayerIndex];
    const view = createBotState(state, seat);
    try {
      const move = modernFn(view);
      if (move == null) return null;
      const { from, to } = move;
      if (typeof from === 'number' && typeof to === 'number') return { from, to };
      console.warn(
        `Modern bot "${botName}" returned a malformed move. Expected { from, to } or null.`
      );
    } catch (err) {
      console.warn(`Modern bot "${botName}" threw: ${err?.stack ?? err}`);
    }
    return null;
  }

  wrapped.__modernBot = true;
  Object.defineProperty(wrapped, 'name', { value: botName });
  return wrapped;
}
