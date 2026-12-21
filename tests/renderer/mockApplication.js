import { testTicker } from './fixtures.js';

// Keep the real stage, graphics, dice and battle manager. Skip GPU initialization.
vi.mock('pixi.js', async importOriginal => {
  const actual = await importOriginal();
  class MockApplication {
    stage = new actual.Container();
    screen = { width: 840, height: 840 };
    ticker = testTicker();
    async init({ canvas }) {
      this.canvas = canvas;
    }
    render() {}
    resize() {}
    destroy() {
      this.stage.destroy();
    }
  }
  return { ...actual, Application: MockApplication };
});
