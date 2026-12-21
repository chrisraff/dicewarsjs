// The browser and the Worker both validate { version, name, replay }.
// This module must remain independent of browser configuration and server moderation.
export const SUBMISSION_VERSION = 1;
export const NAME_MAX_LENGTH = 16;
export const NAME_PATTERN = new RegExp(String.raw`^[\p{L}\p{N} _-]{1,${NAME_MAX_LENGTH}}$`, 'u');

const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u115F\u1160\u3164\uFFA0]/u;
const VISIBLE = /[\p{L}\p{N}]/u;

/** Normalize before counting code points. Hangul fillers match the letter class. */
export function normalizeName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!NAME_PATTERN.test(name) || INVISIBLE.test(name) || !VISIBLE.test(name)) return null;
  return name;
}

export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
