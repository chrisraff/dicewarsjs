import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const indexHtml = readFileSync('index.html', 'utf8');
const icon = name => readFileSync(resolve('public', name));

/** The PNG's IHDR gives width, height, bit depth and color type. */
function expectPng(data, size, alpha) {
  expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(data.subarray(12, 16).toString()).toBe('IHDR');
  expect(data.readUInt32BE(16)).toBe(size);
  expect(data.readUInt32BE(20)).toBe(size);
  expect(data[24]).toBe(8);
  expect(data[25]).toBe(alpha ? 6 : 2); // RGBA for tabs, RGB for the touch icon.
}

describe('site icons', () => {
  it('links only the shipped icons at their actual sizes', () => {
    const links = [...indexHtml.matchAll(/<link\s[^>]*>/g)]
      .map(([tag]) => ({
        rel: /\brel="([^"]*)"/.exec(tag)?.[1],
        path: /\bhref="([^"?]+)/.exec(tag)?.[1],
        sizes: /\bsizes="([^"]*)"/.exec(tag)?.[1],
      }))
      .filter(({ rel }) => /\bicon\b/.test(rel));
    expect(links).toEqual([
      { rel: 'icon', path: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { rel: 'icon', path: '/favicon.png', sizes: '96x96' },
      { rel: 'apple-touch-icon', path: '/apple-touch-icon.png', sizes: '180x180' },
    ]);
  });

  it('ships transparent 16, 32 and 48 pixel images in the ICO fallback', () => {
    const ico = icon('favicon.ico');
    const sizes = [16, 32, 48];
    expect(ico.readUInt16LE(2)).toBe(1); // Icon resource, not a cursor.
    expect(ico.readUInt16LE(4)).toBe(sizes.length);
    sizes.forEach((size, i) => {
      // The six-byte header is followed by one 16-byte entry per image.
      const entry = 6 + 16 * i;
      expect([ico[entry], ico[entry + 1]]).toEqual([size, size]);
      const length = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      expect(offset + length).toBeLessThanOrEqual(ico.length);
      expectPng(ico.subarray(offset, offset + length), size, true);
    });
  });

  it('ships a transparent high-resolution tab icon', () => {
    expectPng(icon('favicon.png'), 96, true);
  });

  it('ships an opaque home-screen icon', () => {
    expectPng(icon('apple-touch-icon.png'), 180, false);
  });
});
