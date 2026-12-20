/**
 * Flash the rounded territory outlines as end-of-turn dice arrive.
 * The transient strokes share one overlay above the batched land.
 *
 * @module renderer/ReinforcementAnimation
 */

const FLASH_COLOR = 0xffd700;
const FLASH_DURATION_MS = 200;
const STAGGER_MS = 40;

/**
 * @param {Array<{areaId: number, oldDice: number, newDice: number}>} changes
 * @param {import('./HexGridRenderer.js').HexGridRenderer} hexGrid
 * @param {import('pixi.js').Ticker} ticker
 * @returns {Promise<void>}
 */
export function animateReinforcements(changes, hexGrid, ticker) {
  hexGrid._cancelReinforcements?.();
  if (changes.length === 0) return Promise.resolve();

  const overlay = hexGrid._reinforcements;
  const totalDuration = changes.length * STAGGER_MS + FLASH_DURATION_MS;
  let elapsed = 0;
  let first = 0;
  let end = 0;

  return new Promise(resolve => {
    function finish() {
      ticker.remove(tick);
      hexGrid._cancelReinforcements = null;
      try {
        overlay.clear();
      } finally {
        resolve();
      }
    }

    function tick(frame) {
      elapsed += frame.deltaMS;
      if (elapsed >= totalDuration) {
        finish();
        return;
      }

      // Only the leading and trailing edges of the stagger change the drawing.
      // Advance both on the same clock so a slow frame can skip expired flashes.
      const nextEnd = Math.min(changes.length, Math.floor(elapsed / STAGGER_MS) + 1);
      const nextFirst = Math.max(0, Math.floor((elapsed - FLASH_DURATION_MS) / STAGGER_MS) + 1);
      if (nextEnd === end && nextFirst === first) return;
      first = nextFirst;
      end = nextEnd;

      try {
        overlay.clear();
        for (let i = first; i < end; i++) {
          const outline = hexGrid._geometry[changes[i].areaId]?.outline;
          if (outline?.length) {
            overlay.poly(outline).stroke({ width: 6, color: FLASH_COLOR, join: 'round' });
          }
        }
      } catch (err) {
        console.error('[ReinforcementAnimation] Animation tick error:', err);
        finish();
      }
    }

    hexGrid._cancelReinforcements = finish;
    ticker.add(tick);
  });
}
