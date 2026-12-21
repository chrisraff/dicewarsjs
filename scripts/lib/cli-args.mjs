// Keep argument parsing independent of the bot registry. Re-encoding a corpus
// must work even when the deployed weights still use an older encoding.
import fs from 'node:fs';
import path from 'node:path';

// User-facing commands use --key value. Reject typos before a long simulation
// or a write to a default path. Only --ref on the curve command can repeat.
export function cliArgs(values, { switches = [], maxPaths = 0, repeat } = {}) {
  const args = process.argv.slice(2);
  const flags = { paths: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) {
      if (flags.paths.length >= maxPaths) cliError(`Unexpected argument "${arg}".`);
      flags.paths.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (name !== repeat && Object.hasOwn(flags, name)) cliError(`${arg} passed more than once.`);
    if (switches.includes(name)) {
      flags[name] = true;
      continue;
    }
    if (!values.includes(name)) cliError(`Unknown flag ${arg}.`);
    const value = args[++i];
    if (!value || value.startsWith('--')) cliError(`${arg} requires a value.`);
    if (name === repeat) (flags[name] ??= []).push(value);
    else flags[name] = value;
  }
  return flags;
}

// PPO uses --key=value. Only the probes also accept bare switches such as --json.
export function parseFlags(argv, known, { allowBare = false } = {}) {
  const opts = {};
  for (const arg of argv) {
    const pair = /^--([^=]+)=(.*)$/.exec(arg);
    if (!pair && !(allowBare && arg.startsWith('--'))) {
      const expected = allowBare ? '--key or --key=value' : '--key=value';
      throw new Error(`Malformed argument "${arg}" — expected ${expected}.`);
    }
    const key = pair ? pair[1] : arg.slice(2);
    if (!known.has(key)) throw new Error(`Unknown flag --${key}. Known: ${[...known].join(', ')}.`);
    opts[key] = pair ? pair[2] : 'true';
  }
  return opts;
}

export function numArg(opts, key, fallback) {
  if (opts[key] === undefined) return fallback;
  const value = Number(opts[key]);
  if (!Number.isFinite(value)) throw new Error(`--${key}=${opts[key]} is not a finite number.`);
  return value;
}

export function loadBotSource(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) throw new Error(`File not found: ${resolved}`);
  return fs.readFileSync(resolved, 'utf-8');
}

const supportsColor = process.stdout.isTTY === true;

export const colors = {
  red: supportsColor ? '\x1b[31m' : '',
  green: supportsColor ? '\x1b[32m' : '',
  yellow: supportsColor ? '\x1b[33m' : '',
  cyan: supportsColor ? '\x1b[36m' : '',
  bold: supportsColor ? '\x1b[1m' : '',
  reset: supportsColor ? '\x1b[0m' : '',
};

export function pass(msg) {
  console.log(`  ${colors.green}[PASS]${colors.reset} ${msg}`);
}

export function fail(msg) {
  console.log(`  ${colors.red}[FAIL]${colors.reset} ${msg}`);
}

export function warn(msg) {
  console.log(`  ${colors.yellow}[WARN]${colors.reset} ${msg}`);
}

export function toTitleCase(kebab) {
  return kebab
    .split('-')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function integerArg(args, name, fallback, min = 1) {
  const raw = args[name] ?? fallback;
  const n = Number(raw);
  if (/^[+-]?\d+$/.test(raw) && Number.isSafeInteger(n) && n >= min) return n;
  const range = min === Number.MIN_SAFE_INTEGER ? '' : ` >= ${min}`;
  const description = min === 1 ? 'a positive integer' : `an integer${range}`;
  cliError(`Invalid --${name} value. Must be ${description}.`);
}

export const ROOT = path.resolve(import.meta.dirname, '../..');

export function displayPath(p) {
  const rel = path.relative(ROOT, p);
  return rel.startsWith('..') ? p : rel;
}

export function cliError(msg) {
  console.error(`${colors.red}${msg}${colors.reset}`);
  process.exit(1);
}

export function printTable([header, ...rows], { right = false, indent = '' } = {}) {
  const widths = header.map((cell, i) => Math.max(cell.length, ...rows.map(row => row[i].length)));
  const align = right ? 'padStart' : 'padEnd';
  function print(row) {
    console.log(indent + row.map((cell, i) => cell[align](widths[i])).join('  '));
  }
  print(header);
  print(widths.map(w => '-'.repeat(w)));
  rows.forEach(print);
}
