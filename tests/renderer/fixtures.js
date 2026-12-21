// Manually step Pixi's clock, including jumps larger than one animation frame.
export function testTicker() {
  const callbacks = new Set();
  return {
    add: fn => callbacks.add(fn),
    remove: fn => callbacks.delete(fn),
    advance(deltaMS = 16) {
      for (const fn of [...callbacks]) fn({ deltaMS, deltaTime: deltaMS / 16 });
    },
    get count() {
      return callbacks.size;
    },
  };
}

// jsdom has no canvas painter. Leave the Pixi objects and texture lifetimes real.
export function stubCanvas() {
  const ctx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    fillRect() {},
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    arc() {},
    ellipse() {},
    drawImage: vi.fn(),
    transform: vi.fn(),
    fill() {},
    stroke() {},
    strokeText: vi.fn(),
    fillText: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  return ctx;
}
