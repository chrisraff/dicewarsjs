// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { fitViewport } from '../../src/ui/fitViewport.js';

describe('phone viewport sizing', () => {
  const height = root => root.style.getPropertyValue('--dw-visible-height');

  it('permits pinch zoom and constrains the canvas before the first resize', () => {
    const { window } = new JSDOM(readFileSync('index.html', 'utf8'));
    const viewport = window.document.querySelector('meta[name="viewport"]');
    expect(viewport.content).toContain('width=device-width');
    expect(viewport.content).not.toMatch(/user-scalable|maximum-scale/);

    // Pixi can start at 800px, wider than the phone. On Chromium this
    // expands innerWidth, which Pixi then reads back on every rotation.
    const canvas = window.document.getElementById('pixi-canvas');
    expect(canvas.getAttribute('aria-hidden')).toBe('true');
    canvas.style.cssText = 'width: 800px; height: 600px';
    const style = window.getComputedStyle(canvas);
    expect(style.maxWidth).toBe('100%');
    expect(style.maxHeight).toBe('100%');
    window.close();
  });

  it('fits a shorter visible area and follows the browser bar without a window resize', () => {
    const root = document.createElement('div');
    const viewport = Object.assign(new EventTarget(), { height: 837 });
    const view = Object.assign(new EventTarget(), { innerHeight: 956, visualViewport: viewport });
    const detach = fitViewport(root, view);
    expect(height(root)).toBe('837px');

    viewport.height = 715.5;
    viewport.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('715.5px');
    viewport.height = 956;
    viewport.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('956px');

    // A rotation can change the canvas height before the visual viewport.
    view.innerHeight = 380;
    view.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('380px');
    view.innerHeight = 0;
    view.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('380px');

    view.innerHeight = 812;
    view.dispatchEvent(new Event('pageshow'));
    expect(height(root)).toBe('812px');
    detach();
    for (const target of [view, viewport]) target.dispatchEvent(new Event('resize'));
    view.dispatchEvent(new Event('pageshow'));
    expect(height(root)).toBe('');
  });

  it('follows window height in a web view without the Visual Viewport API', () => {
    const root = document.createElement('div');
    const view = Object.assign(new EventTarget(), { innerHeight: 640 });
    const detach = fitViewport(root, view);
    expect(height(root)).toBe('640px');
    view.innerHeight = 320;
    view.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('320px');
    detach();
  });

  it('keeps the layout still during pinch zoom and still accounts for a toolbar', () => {
    const root = document.createElement('div');
    const viewport = Object.assign(new EventTarget(), { height: 740, scale: 1 });
    const view = Object.assign(new EventTarget(), { innerHeight: 844, visualViewport: viewport });
    const detach = fitViewport(root, view);
    expect(height(root)).toBe('740px');
    viewport.height = 370;
    viewport.scale = 2;
    viewport.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('740px');
    viewport.height = 400;
    viewport.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('800px');
    detach();
  });
});
