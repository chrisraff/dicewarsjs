import { contrast, parseColor, relativeLuminance, surface, WCAG } from './contrast.js';

it('reads the same channels from CSS hex and functional notation', () => {
  expect(parseColor('#1a1a2e')).toEqual(parseColor('rgb(26, 26, 46)'));
  expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
  expect(parseColor('#13a8')).toEqual(parseColor('#1133aa88'));
  expect(parseColor('#13a8').a).toBeCloseTo(136 / 255);
  expect(parseColor('RGBA(0,0,0,.5)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
});

it('rejects unresolved, malformed and out-of-range colors before measuring them', () => {
  expect(() => parseColor('var(--text)')).toThrow(/Unsupported/);
  expect(() => parseColor({ r: 1 })).toThrow(/Invalid/);
  expect(() => parseColor('rgb(1.2.3,0,0)')).toThrow(/Invalid/);
  expect(() => parseColor('rgb(256,0,0)')).toThrow(/out of range/);
  expect(() => parseColor({ r: 0, g: 0, b: 0, a: 2 })).toThrow(/out of range/);
});

it('matches the WCAG reference ratios and AA thresholds', () => {
  expect(WCAG).toEqual({ AA_TEXT: 4.5, AA_NON_TEXT: 3 });
  expect(contrast('#000', '#fff')).toBeCloseTo(21);
  expect(contrast('#fff', '#000')).toBeCloseTo(21);
  expect(contrast('#777', '#fff')).toBeCloseTo(4.48);
  expect(relativeLuminance('#000')).toBe(0);
  expect(relativeLuminance('#fff')).toBeCloseTo(1);
});

it('requires an opaque base and composites each translucent layer before measuring ink', () => {
  expect(() => relativeLuminance('#fff1')).toThrow(/opaque/);
  expect(() => surface('#0005', '#fff')).toThrow(/opaque/);
  expect(() => contrast('#fff', '#0005')).toThrow(/opaque/);
  const flat = surface('#e8e8f0', 'rgba(240,240,245,0.9)', 'rgba(0,0,0,0.6)');
  expect(flat.r).toBeCloseTo(239.2 * 0.4);
  expect(contrast('#000', { ...flat, a: 1 - 1e-12 })).toBeCloseTo(contrast('#000', flat), 9);
  expect(contrast('rgba(255,255,255,0.5)', '#000')).toBeCloseTo(
    contrast('rgb(127.5,127.5,127.5)', '#000'),
    5
  );
});
