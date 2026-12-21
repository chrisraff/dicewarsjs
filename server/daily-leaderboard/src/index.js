import { BOARD_FIELDS, verifyDailyReplay } from '../../../src/game/verifyDailyReplay.js';
import { dailyDate, DAILY_DATE_PATTERN } from '../../../src/game/dailyChallenge.js';
import { SUBMISSION_VERSION, isPlainObject } from '../../../src/game/dailySubmission.js';
import { isBlockedName, normalizeName } from './names.js';
import {
  MAX_REQUESTS_PER_IP,
  MAX_SUBMISSIONS_PER_IP,
  chargeRequest,
  findSubmittedResult,
  insertResult,
  rankOf,
  readTopWins,
  readTotals,
} from './db.js';

// Re-exported so a test can drive the Worker and read its constants from one
// module; `SUBMISSION_VERSION` itself is shared with the client, not declared here.
export { MAX_REQUESTS_PER_IP, MAX_SUBMISSIONS_PER_IP, SUBMISSION_VERSION };

export const DEFAULT_ALLOWED_ORIGINS =
  'https://dicewars.cc,http://localhost:3000,http://localhost:4173';

// Bound both the input size and nesting before traversing or stringifying a replay.
export const MAX_BODY_BYTES = 64 * 1024;

export const MAX_JSON_DEPTH = 32;

const MS_PER_DAY = 86400000;

export default { fetch: handleRequest };

export async function handleRequest(request, env) {
  const cors = corsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Accept',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  let route;
  try {
    route = matchRoute(new URL(request.url).pathname);
  } catch {
    return fail(cors, 400, 'invalid_body', 'Malformed request URL.');
  }
  if (!route) return fail(cors, 404, 'not_found', 'No such endpoint.');
  if (!DAILY_DATE_PATTERN.test(route.date)) {
    return fail(cors, 400, 'invalid_body', 'Board date must be formatted YYYY-MM-DD.');
  }

  try {
    if (route.kind === 'board' && request.method === 'GET') {
      return await getBoard(env, route.date, cors);
    }
    if (route.kind === 'results' && request.method === 'POST') {
      return await postResult(request, env, route.date, cors);
    }
  } catch (err) {
    console.error('[daily-leaderboard] request failed:', err?.stack ?? err);
    return fail(cors, 503, 'unavailable', 'The leaderboard is temporarily unavailable.');
  }

  return fail(cors, 405, 'method_not_allowed', `${request.method} is not allowed here.`);
}

// A Worker can be mounted under a path prefix. Match the last daily segment.
function matchRoute(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  const start = parts.lastIndexOf('daily');
  if (start === -1) return null;
  const rest = parts.slice(start + 1);
  if (rest.length === 1) return { kind: 'board', date: rest[0] };
  if (rest.length === 2 && rest[1] === 'results') return { kind: 'results', date: rest[0] };
  return null;
}

async function getBoard(env, date, cors) {
  const [entries, totals] = await Promise.all([
    readTopWins(env.DB, date),
    readTotals(env.DB, date),
  ]);
  return json(cors, 200, { date, entries, totals });
}

// Reject malformed submissions before charging an attempt. Charge before
// simulation so failed verification still counts against the CPU budget.
async function postResult(request, env, date, cors) {
  const invalid = message => fail(cors, 400, 'invalid_body', message);
  // CORS alone cannot stop a cross-origin write. Check both origin and type.
  if (!isAllowedOrigin(request, env)) {
    return fail(cors, 403, 'forbidden', 'This leaderboard does not accept results from that page.');
  }
  const contentType = request.headers.get('Content-Type') ?? '';
  if (!/^application\/json\b/i.test(contentType.trim())) {
    return fail(cors, 415, 'invalid_body', 'Submissions must be sent as application/json.');
  }

  if (!isOpenBoard(date)) {
    return fail(
      cors,
      400,
      'date_closed',
      "That board is closed — only today's and yesterday's results can be posted."
    );
  }

  // Reject oversized bodies before reading, then check the actual UTF-8 length.
  const declared = Number(request.headers.get('Content-Length'));
  if (!Number.isFinite(declared) || declared <= 0) {
    return invalid('Submissions must declare their Content-Length.');
  }
  if (declared > MAX_BODY_BYTES) {
    return invalid('Submission is too large.');
  }

  let raw;
  try {
    raw = await request.text();
  } catch {
    return invalid('Submission body could not be read.');
  }
  if (encoder.encode(raw).length > MAX_BODY_BYTES) {
    return invalid('Submission is too large.');
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return invalid('Submission body is not valid JSON.');
  }
  if (!isPlainObject(body)) {
    return invalid('Submission body must be an object.');
  }
  if (exceedsDepth(body, MAX_JSON_DEPTH)) {
    return invalid('Submission body is nested too deeply.');
  }
  if (body.version !== SUBMISSION_VERSION) {
    return invalid(
      `Unsupported submission version ${JSON.stringify(body.version)}; this server speaks ${SUBMISSION_VERSION}.`
    );
  }

  const name = normalizeName(body.name);
  if (name === null) {
    return fail(
      cors,
      400,
      'name_rejected',
      'Pick a name of 1-16 letters, numbers, spaces, hyphens or underscores.'
    );
  }
  if (isBlockedName(name)) {
    return fail(cors, 400, 'name_blocked', 'That name is not available. Pick another.');
  }

  // Fail closed instead of writing an unsalted address identifier.
  if (!env.IP_SALT) {
    console.error('[daily-leaderboard] IP_SALT is not set; refusing to store submissions.');
    return fail(cors, 503, 'unavailable', 'The leaderboard is temporarily unavailable.');
  }
  // The date is in the preimage, so the digest is a per-day pseudonym rather
  // than a stable one: both counters and the duplicate index are date-scoped
  // already, so nothing here needs to recognize an address across boards.
  const ipHash = await sha256(`${env.IP_SALT}:${date}:${clientAddress(request, env)}`);

  if (!(await chargeRequest(env.DB, date, ipHash))) {
    return fail(
      cors,
      429,
      'rate_limited',
      `Only ${MAX_REQUESTS_PER_IP} submissions a day can be tried from one connection.`
    );
  }

  const replayHash = await sha256(safeStringify(replayIdentity(date, body.replay)));
  const lookup = () => findSubmittedResult(env.DB, date, ipHash, replayHash);

  // A lost response may lead to an identical retry. Reuse the result only
  // for the same address, board, replay and normalized name.
  function retry(existing) {
    if (!existing || existing.name !== name) {
      return fail(cors, 400, 'duplicate', 'You have already posted that game to this board.');
    }
    return acceptedResult(cors, env.DB, date, existing, 200);
  }
  const existing = await lookup();
  if (existing) return retry(existing);

  const verdict = verifyDailyReplay(date, body.replay);
  if (!verdict.ok) return fail(cors, 400, verdict.code, verdict.message);

  let inserted;
  try {
    inserted = await insertResult(env.DB, { date, name, ...verdict, ipHash, replayHash });
  } catch (err) {
    // A concurrent request may have committed after the lookup.
    if (!isUniqueViolation(err)) throw err;
    return retry(await lookup());
  }

  if (!inserted.accepted) {
    return fail(
      cors,
      429,
      'rate_limited',
      `Only ${MAX_SUBMISSIONS_PER_IP} results per day can be posted from one connection.`
    );
  }
  return acceptedResult(cors, env.DB, date, { ...inserted, ...verdict }, 201);
}

// A failed read after commit must never make a stored submission look lost.
async function acceptedResult(cors, db, date, entry, status) {
  const { won, turns } = entry;
  let position;
  try {
    const rank = won ? await rankOf(db, date, entry) : null;
    position = { rank, totals: await readTotals(db, date) };
  } catch (err) {
    console.error(
      '[daily-leaderboard] result stored, but reading the board back failed:',
      err?.stack ?? err
    );
    position = { rank: null, totals: { finished: 0, won: 0 } };
  }
  return json(cors, status, { accepted: true, won, turns, ...position });
}

const encoder = new TextEncoder();

// Use an explicit stack so deeply nested input cannot exhaust the call stack.
function exceedsDepth(value, limit) {
  const stack = [{ node: value, depth: 1 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (depth > limit) return true;
    for (const child of Array.isArray(node) ? node : Object.values(node)) {
      if (child && typeof child === 'object') stack.push({ node: child, depth: depth + 1 });
    }
  }
  return false;
}

function safeStringify(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return '\u0000unserializable';
  }
}

// Stable board field order excludes timestamps, result claims and bot labels.
function replayIdentity(date, replay) {
  const config = replay && typeof replay === 'object' ? replay.config : null;
  const board =
    config && typeof config === 'object'
      ? Object.fromEntries(BOARD_FIELDS.map(field => [field, config[field] ?? null]))
      : null;
  return {
    date,
    config: board,
    actions: replay && typeof replay === 'object' ? (replay.actions ?? null) : null,
  };
}

function isUniqueViolation(err) {
  const text = `${err?.message ?? ''} ${err?.cause?.message ?? ''}`;
  return /UNIQUE constraint failed/i.test(text);
}

export function isOpenBoard(date, now = new Date()) {
  return date === dailyDate(now) || date === dailyDate(new Date(now.getTime() - MS_PER_DAY));
}

function clientAddress(request, env) {
  const direct = request.headers.get('CF-Connecting-IP');
  if (direct) return direct;
  // Forwarded addresses are only trusted in explicitly configured local development.
  if (env?.TRUST_FORWARDED_FOR === '1') {
    const forwarded = request.headers.get('X-Forwarded-For');
    if (forwarded) return forwarded.split(',')[0].trim();
  }
  return 'unknown';
}

export async function sha256(input) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  // Vary regardless: the response body is origin-independent but the headers
  // are not, so a shared cache must not serve one origin's answer to another.
  const headers = { Vary: 'Origin' };
  if (isAllowedOrigin(request, env)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function allowedOrigins(env) {
  return (env?.ALLOWED_ORIGINS ?? DEFAULT_ALLOWED_ORIGINS)
    .split(',')
    .map(origin => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function isAllowedOrigin(request, env) {
  const origin = request.headers.get('Origin');
  return !!origin && allowedOrigins(env).includes(origin);
}

function json(cors, status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...cors,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      // Every response here is JSON; say so and stop a browser guessing otherwise.
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function fail(cors, status, error, message) {
  return json(cors, status, { error, message });
}
