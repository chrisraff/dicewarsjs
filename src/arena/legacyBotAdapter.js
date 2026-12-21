import { legacyMove, legacyView } from '../engine/legacyView.js';

/** Adapt a game-object strategy to the arena's sanitized BotState interface. */
export function adaptLegacyBot(legacyAiFn, name) {
  const botName = name || legacyAiFn.name || 'legacy_bot';

  function wrappedBot({ allAreas, players, myPlayer, totalPlayers, random }) {
    const areas = new Array(1); // Index 0 is the unused sentinel.
    for (const area of allAreas) areas[area.id] = area;

    // Arena views put the acting seat first, followed by the other seats in ID order.
    const order = [myPlayer];
    for (let i = 0; i < totalPlayers; i++) {
      if (i !== myPlayer) order.push(i);
    }
    const view = legacyView(areas, players, order, 0, random);
    try {
      return legacyMove(view, legacyAiFn(view));
    } catch (err) {
      console.warn(`Legacy bot "${botName}" threw: ${err.message}`);
      return null;
    }
  }

  Object.defineProperty(wrappedBot, 'name', { value: botName });
  return wrappedBot;
}
