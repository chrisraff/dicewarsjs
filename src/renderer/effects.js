import { Graphics } from 'pixi.js';

const GOLD = 0xffd700;
const FLASH_MS = 200;
const STAGGER_MS = 40;
const BURST_MS = 500;
const PARTICLES = 20;

// All effects use Pixi's clock. Release the waiting turn even if drawing fails
// or the board is cleared before the last frame.
export function animate(ticker, duration, draw, cleanup) {
  let cancel;
  const done = new Promise(resolve => {
    let elapsed = 0;
    cancel = () => {
      ticker.remove(tick);
      try {
        cleanup?.();
      } finally {
        resolve();
      }
    };

    function tick({ deltaMS }) {
      elapsed += deltaMS;
      try {
        draw?.(Math.min(elapsed, duration));
        if (elapsed < duration) return;
      } catch (err) {
        console.error('[Renderer] Animation tick failed:', err);
      }
      cancel();
    }

    ticker.add(tick);
  });
  return { done, cancel };
}

export function burst(container, ticker, x, y, color = GOLD) {
  const particles = Array.from({ length: PARTICLES }, (_, i) => {
    const angle = (Math.PI * 2 * i) / PARTICLES + (Math.random() - 0.5) * 0.5;
    const speed = 1.5 + Math.random() * 2.5;
    const gfx = new Graphics();
    const size = 3 + Math.random() * 2;
    gfx.rect(-size / 2, -size / 2, size, size).fill(color);
    gfx.position.set(x, y);
    container.addChild(gfx);
    return { gfx, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
  });

  animate(
    ticker,
    BURST_MS,
    elapsed => {
      const alpha = 1 - elapsed / BURST_MS;
      for (const p of particles) {
        p.gfx.x += p.vx;
        p.gfx.y += p.vy;
        p.gfx.alpha = alpha;
        p.vx *= 0.96;
        p.vy *= 0.96;
      }
    },
    () => {
      for (const { gfx } of particles) {
        try {
          container.removeChild(gfx);
          gfx.destroy();
        } catch (err) {
          console.warn('[Renderer] Particle cleanup failed:', err);
        }
      }
    }
  );
}

export function animateReinforcements(changes, grid, ticker) {
  grid._cancelReinforcements?.();
  if (!changes.length) return Promise.resolve();
  const overlay = grid._reinforcements;
  const duration = changes.length * STAGGER_MS + FLASH_MS;
  let first = 0;
  let end = 0;

  // Only the leading and trailing edges of the stagger change the drawing.
  function draw(elapsed) {
    if (elapsed >= duration) return;
    const nextEnd = Math.min(changes.length, Math.floor(elapsed / STAGGER_MS) + 1);
    const nextFirst = Math.max(0, Math.floor((elapsed - FLASH_MS) / STAGGER_MS) + 1);
    if (nextEnd === end && nextFirst === first) return;
    first = nextFirst;
    end = nextEnd;
    overlay.clear();
    for (let i = first; i < end; i++) {
      const outline = grid._geometry[changes[i].areaId]?.outline;
      if (outline?.length) overlay.poly(outline).stroke({ width: 6, color: GOLD, join: 'round' });
    }
  }

  const { done, cancel } = animate(ticker, duration, draw, () => {
    grid._cancelReinforcements = null;
    overlay.clear();
  });
  grid._cancelReinforcements = cancel;
  return done;
}
