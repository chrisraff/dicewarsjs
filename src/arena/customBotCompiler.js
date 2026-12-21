import { createBotState } from './botState.js';
import { createGame } from '../engine/GameRunner.js';

/**
 * Compile a bot body once and check its return shape on a seeded board.
 * The match runner checks each actual move against the current engine state.
 * @returns {{ fn: Function, warnings: string[] }}
 */
export function compileCustomBot(source, name) {
  if (typeof source !== 'string' || !source.trim()) {
    throw new SyntaxError('Bot source must be a non-empty string');
  }
  let fn;
  try {
    fn = new Function('state', source);
  } catch (err) {
    throw new SyntaxError(`Syntax error: ${err.message}`, { cause: err });
  }

  const botState = createBotState(createGame({ seed: 1, playerCount: 2 }), 0);
  let result;
  try {
    result = fn(botState);
  } catch (err) {
    throw new Error(`Runtime error: ${err instanceof Error ? err.message : String(err)}`, {
      cause: err,
    });
  }

  const warnings = [];
  if (result == null) {
    warnings.push('Bot returned null on test run (ends turn immediately)');
  } else if (typeof result !== 'object') {
    throw new Error(`Bot must return { from, to } or null, got ${typeof result}`);
  } else if (typeof result.from !== 'number' || typeof result.to !== 'number') {
    throw new Error('Bot must return { from: number, to: number } or null');
  }

  fn.botName = name;
  return { fn, warnings };
}
