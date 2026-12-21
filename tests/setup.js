// Pixi probes canvas blending at import time, including in jsdom.
if (typeof HTMLCanvasElement !== 'undefined' && !HTMLCanvasElement.prototype.getContext.__stubbed) {
  HTMLCanvasElement.prototype.getContext = function getContext() {
    return {
      fillStyle: '',
      globalCompositeOperation: '',
      fillRect: () => {},
      drawImage: () => {},
      getImageData: () => ({ data: [0, 0, 0, 0] }),
    };
  };
  HTMLCanvasElement.prototype.getContext.__stubbed = true;
}

// Assume no system motion preference unless a test overrides it.
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = query => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  });
}
