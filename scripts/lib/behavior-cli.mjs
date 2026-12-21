import { DEFAULT_MDE, parseMdeOverrides } from './behavior-core.mjs';

// Keep progress and diagnostics off the JSON stream.
export const log = console.error;
export const writeReport = report => process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
export const names = list =>
  list
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
export const DEFAULT_OPPONENTS = 'Default,Adaptive,Example,Expectimax,Lookahead';

export function die(message) {
  log(message);
  process.exit(1);
}

export function thresholds(raw) {
  try {
    const overrides = parseMdeOverrides(raw, {});
    return { mde: { ...DEFAULT_MDE, ...overrides }, overrides };
  } catch (err) {
    die(`Invalid --mde: ${err.message}`);
  }
}
