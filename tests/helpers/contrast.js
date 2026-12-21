// WCAG 2.x luminance and contrast for the UI's sRGB colors.
export const WCAG = { AA_TEXT: 4.5, AA_NON_TEXT: 3 };

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGBA = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i;

function channels(input) {
  if (input && typeof input === 'object') return { a: 1, ...input };
  const text = String(input).trim();
  const hex = HEX.exec(text)?.[1];
  if (hex) {
    const digits = hex.length < 5 ? [...hex].map(c => c + c).join('') : hex;
    const [r, g, b, alpha = 255] = digits.match(/../g).map(pair => parseInt(pair, 16));
    return { r, g, b, a: alpha / 255 };
  }
  const match = RGBA.exec(text);
  if (!match) throw new Error(`Unsupported color "${input}"`);
  const [, r, g, b, a = 1] = match;
  return { r: Number(r), g: Number(g), b: Number(b), a: Number(a) };
}

export function parseColor(input) {
  const { r, g, b, a } = channels(input);
  if (![r, g, b, a].every(Number.isFinite))
    throw new Error(`Invalid color ${JSON.stringify(input)}`);
  if ([r, g, b].some(c => c < 0 || c > 255) || a < 0 || a > 1) {
    throw new Error(`Color out of range ${JSON.stringify(input)}`);
  }
  return { r, g, b, a };
}

function opaque(input) {
  const color = parseColor(input);
  // CSS color mixing can produce an alpha just below one by rounding.
  if (color.a < 1 - 1e-9)
    throw new Error('The background must be opaque. Flatten it with surface() first.');
  return color;
}

function composite(bottom, top) {
  const color = parseColor(top);
  const mix = k => color[k] * color.a + bottom[k] * (1 - color.a);
  return { r: mix('r'), g: mix('g'), b: mix('b'), a: 1 };
}

/** Flatten translucent UI layers in paint order, starting from the page background. */
export function surface(base, ...layers) {
  return layers.reduce(composite, opaque(base));
}

function linear(channel) {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance({ r, g, b }) {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function relativeLuminance(color) {
  return luminance(opaque(color));
}

export function contrast(fg, bg) {
  const base = opaque(bg);
  const l1 = luminance(composite(base, fg));
  const l2 = luminance(base);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
