// Drive real HTTP requests, recorded games and the production schema through the Worker.
import {
  handleRequest,
  isOpenBoard,
  MAX_BODY_BYTES,
  MAX_JSON_DEPTH,
  MAX_REQUESTS_PER_IP,
  MAX_SUBMISSIONS_PER_IP,
  SUBMISSION_VERSION,
  sha256,
} from '../../server/daily-leaderboard/src/index.js';
import { SQL, insertResult } from '../../server/daily-leaderboard/src/db.js';
import { createTestDatabase } from './d1Sqlite.js';
import { BOARD, playDailyGame, throughTurn } from './dailyReplayFixture.js';

const NOW = new Date(`${BOARD}T12:00:00Z`);
const ORIGIN = 'https://dicewars.cc';
const BASE = 'https://daily.example.workers.dev';
const IP = '203.0.113.7';
const OTHER = '198.51.100.200';
let db, env, fastWin, slowWin, loss, otherLoss;
beforeAll(async () => {
  fastWin = await playDailyGame();
  slowWin = await playDailyGame({ margin: 2 });
  loss = await playDailyGame({ margin: 3 });
  otherLoss = await playDailyGame({ margin: 0 });
});

beforeEach(() => {
  db = createTestDatabase();
  env = { DB: db.DB, IP_SALT: 'test-salt', ALLOWED_ORIGINS: `${ORIGIN},http://localhost:3000` };
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  db.close();
});

// Node's Request constructor does not set Content-Length. A browser sending the
// client's string body does. Pass null to omit a header entirely.
function request({
  date = BOARD,
  name = 'Ivan',
  replay = fastWin.replay,
  ip = IP,
  origin = ORIGIN,
  contentType = 'application/json',
  body = JSON.stringify({ version: SUBMISSION_VERSION, name, replay }),
  contentLength = String(new TextEncoder().encode(body).length),
  headers,
} = {}) {
  const req = new Request(`${BASE}/daily/${date}/results`, { method: 'POST', body, headers });
  for (const [key, value] of Object.entries({
    'CF-Connecting-IP': ip,
    Origin: origin,
    'Content-Type': contentType,
    'Content-Length': contentLength,
  })) {
    if (value === null) req.headers.delete(key);
    else req.headers.set(key, value);
  }
  return req;
}

const post = options => handleRequest(request(options), env);
const get = (date = BOARD, origin = ORIGIN) =>
  handleRequest(
    new Request(`${BASE}/daily/${date}`, { headers: origin ? { Origin: origin } : {} }),
    env
  );
const board = async () => (await get()).json();
const rowCount = () => db.sqlite.prepare('SELECT COUNT(*) AS n FROM results').get().n;
const hashFor = (ip, date) => sha256(`${env.IP_SALT}:${date}:${ip}`);
async function ipCount(table, ip, date) {
  const query = db.sqlite.prepare(`SELECT count FROM ${table} WHERE date = ? AND ip_hash = ?`);
  return query.get(date, await hashFor(ip, date))?.count ?? 0;
}
const attempts = (ip = IP, date = BOARD) => ipCount('requests_per_ip', ip, date);
const submissions = () => ipCount('submissions_per_ip', IP, BOARD);
const captureErrors = () => vi.spyOn(console, 'error').mockImplementation(() => {});

async function expectError(pending, status, error) {
  const response = await pending;
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body).toMatchObject({ error, message: expect.any(String) });
  return body.message;
}

describe('results and ranking', () => {
  it('serves empty and historical boards, closing submissions outside the two-day window', async () => {
    for (const date of [BOARD, '2020-01-01']) {
      const response = await get(date);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ date, entries: [], totals: { finished: 0, won: 0 } });
    }
    for (const date of ['2026-09-13', '2026-09-17']) {
      await expectError(post({ date }), 400, 'date_closed');
    }
    await expectError(get('yesterday'), 400, 'invalid_body');
    expect(isOpenBoard('2026-09-15', new Date('2026-09-16T23:59:59Z'))).toBe(true);
    expect(isOpenBoard('2026-09-15', new Date('2026-09-17T00:00:01Z'))).toBe(false);
    expect(isOpenBoard('2026-09-17', new Date('2026-09-17T00:00:01Z'))).toBe(true);
  });

  it('stores only verified statistics and digests, ignoring claims in replay metadata', async () => {
    const replay = { ...fastWin.replay, metadata: { turnCount: 1, winner: 3 } };
    const response = await post({ replay });
    expect(response.status).toBe(201);
    const { turns, attacks, captures } = fastWin.journal;
    expect(await response.json()).toEqual({
      accepted: true,
      won: true,
      turns,
      rank: 1,
      totals: { finished: 1, won: 1 },
    });
    expect(db.sqlite.prepare('SELECT * FROM results').get()).toEqual({
      id: 1,
      name: 'Ivan',
      date: BOARD,
      won: 1,
      drew: 0,
      turns,
      attacks,
      captures,
      created_at: NOW.toISOString(),
      ip_hash: await hashFor(IP, BOARD),
      replay_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('ranks faster wins first, counts losses separately and re-ranks earlier submissions', async () => {
    const first = await post({ name: 'Slowpoke', replay: slowWin.replay });
    expect((await first.json()).rank).toBe(1);
    const second = await post({ name: 'Speedy' });
    expect(await second.json()).toMatchObject({ rank: 1, turns: fastWin.journal.turns });
    const third = await post({ name: 'Unlucky', replay: loss.replay });
    expect(third.status).toBe(201);
    const totals = { finished: 3, won: 2 };
    expect(await third.json()).toEqual({
      accepted: true,
      won: false,
      turns: loss.journal.turns,
      rank: null,
      totals,
    });
    const at = NOW.toISOString();
    expect(await board()).toEqual({
      date: BOARD,
      totals,
      entries: [
        { rank: 1, name: 'Speedy', turns: fastWin.journal.turns, at },
        { rank: 2, name: 'Slowpoke', turns: slowWin.journal.turns, at },
      ],
    });
  });

  it('retains turn-cap draws separately from eliminations and leaves them unranked', async () => {
    await insertResult(db.DB, {
      date: BOARD,
      name: 'Ada',
      won: false,
      drew: true,
      turns: 75,
      attacks: 1,
      captures: 0,
      ipHash: await hashFor(IP, BOARD),
      replayHash: 'draw',
    });
    expect(db.sqlite.prepare('SELECT won, drew FROM results').get()).toEqual({ won: 0, drew: 1 });
    expect(await board()).toEqual({ date: BOARD, entries: [], totals: { finished: 1, won: 0 } });
  });

  it('allows identical games from different addresses and breaks timestamp ties by insertion order', async () => {
    expect((await post({ name: 'First' })).status).toBe(201);
    const second = await post({ name: 'Second', ip: OTHER });
    expect(second.status).toBe(201);
    expect((await second.json()).rank).toBe(2);
    expect((await board()).entries.map(e => e.name)).toEqual(['First', 'Second']);
  });

  it('recognizes retries despite changed metadata or key order but rejects a different name', async () => {
    const first = await post();
    expect(first.status).toBe(201);
    const result = await first.json();
    const reordered = Object.fromEntries(Object.entries(fastWin.replay).reverse());
    for (const replay of [
      fastWin.replay,
      { ...fastWin.replay, metadata: { changed: true } },
      reordered,
    ]) {
      const retry = await post({ name: '  Ivan ', replay });
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual(result);
    }
    await expectError(post({ name: 'Someone' }), 400, 'duplicate');
    expect(rowCount()).toBe(1);
    expect(await submissions()).toBe(1);
    expect(await attempts()).toBe(5);
  });
});

describe('submission validation', () => {
  it('checks name syntax and invisible characters on the server before charging', async () => {
    for (const name of ['', '   ', 'x'.repeat(17), '<b>hi</b>', '🔥', 42, 'Iv\u3164an', '- _ -']) {
      await expectError(post({ name }), 400, 'name_rejected');
    }
    expect(await attempts()).toBe(0);
    expect(rowCount()).toBe(0);
  });

  it('moderates well-formed names, including reserved words in compatibility alphabets', async () => {
    for (const name of ['admin', 'M O D', 'Dicewars', 'sh1t', '𝐚dmin', 'ａｄｍｉｎ']) {
      expect(await expectError(post({ name }), 400, 'name_blocked')).toMatch(/not available/i);
    }
    expect((await post({ name: '  E\u0301va   Ó-Neil_2 ' })).status).toBe(201);
    expect((await board()).entries[0].name).toBe('Éva Ó-Neil_2');
    expect(await attempts()).toBe(1);
    expect(await submissions()).toBe(1);
  });

  it('checks the actual replay against the right board and the production turn cap', async () => {
    const { replay } = fastWin;
    const actions = [...replay.actions];
    actions[actions.length - 2] = { type: 'END_TURN' };
    await expectError(post({ replay: { ...replay, actions } }), 400, 'unverifiable');
    await expectError(post({ replay: wrongBoard() }), 400, 'wrong_board');
    // At a test cap of 12 this would be a draw.
    await expectError(post({ replay: throughTurn(replay, 12) }), 400, 'not_finished');
    for (const malformed of [null, {}, { version: 2, config: {}, actions: [] }]) {
      const code = malformed === null ? 'unverifiable' : 'wrong_board';
      await expectError(post({ replay: malformed }), 400, code);
    }
    expect(rowCount()).toBe(0);
  });

  it('refuses malformed JSON, non-object envelopes and unknown versions', async () => {
    for (const body of ['{ not json', '[]', '"hello"', '{"version":2,"name":"Ivan","replay":{}}']) {
      await expectError(post({ body }), 400, 'invalid_body');
    }
    const consumed = request();
    await consumed.text();
    expect(await expectError(handleRequest(consumed, env), 400, 'invalid_body')).toMatch(
      /could not be read/
    );
    expect(await attempts()).toBe(0);
  });

  it('rejects absent, invalid and oversized length declarations before reading the body', async () => {
    for (const contentLength of [null, 'lots', '', '0', '-1', String(MAX_BODY_BYTES + 1)]) {
      const req = request({ contentLength });
      const message = await expectError(handleRequest(req, env), 400, 'invalid_body');
      expect(message).toMatch(/Content-Length|too large/i);
      expect(req.bodyUsed).toBe(false);
    }
    expect(await attempts()).toBe(0);
  });

  it('checks actual UTF-8 bytes even when the declared size and string length are below the cap', async () => {
    const body = JSON.stringify({ pad: 'あ'.repeat(MAX_BODY_BYTES / 2) });
    expect(body.length).toBeLessThan(MAX_BODY_BYTES);
    expect(await expectError(post({ body, contentLength: '20' }), 400, 'invalid_body')).toMatch(
      /too large/i
    );
    expect(await attempts()).toBe(0);
  });

  it('bounds JSON depth before serializing hostile inputs', async () => {
    const nested = depth =>
      `{"version":1,"name":"Ivan","replay":${'['.repeat(depth)}${']'.repeat(depth)}}`;
    for (const depth of [MAX_JSON_DEPTH, 15000]) {
      const message = await expectError(post({ body: nested(depth) }), 400, 'invalid_body');
      expect(message).toMatch(/nested too deeply/);
    }
    // The outer object occupies one level. A nested array at the cap reaches verification.
    await expectError(post({ body: nested(MAX_JSON_DEPTH - 1) }), 400, 'unverifiable');
  });

  it('fails closed if IP_SALT is missing', async () => {
    const log = captureErrors();
    delete env.IP_SALT;
    await expectError(post(), 503, 'unavailable');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('IP_SALT'));
    expect(rowCount()).toBe(0);
  });
});

function wrongBoard() {
  const { replay } = fastWin;
  return { ...replay, config: { ...replay.config, seed: 424242 } };
}

describe('rate limiting', () => {
  it('charges failed verification and refuses even a valid game once attempts are spent', async () => {
    const replay = wrongBoard();
    for (let i = 0; i < MAX_REQUESTS_PER_IP; i++) {
      await expectError(post({ replay }), 400, 'wrong_board');
    }
    await expectError(post(), 429, 'rate_limited');
    expect(await submissions()).toBe(0);
    expect((await post({ ip: OTHER })).status).toBe(201);
  });

  it('allows three distinct results per address per board', async () => {
    expect(MAX_SUBMISSIONS_PER_IP).toBe(3);
    for (const { replay } of [fastWin, slowWin, loss]) {
      expect((await post({ replay })).status).toBe(201);
    }
    await expectError(post({ replay: otherLoss.replay }), 429, 'rate_limited');
    expect(rowCount()).toBe(3);
    expect((await post({ ip: OTHER })).status).toBe(201);
  });

  it('applies the conditional SQL request cap when attempts arrive together', async () => {
    const replay = wrongBoard();
    const codes = await Promise.all(
      Array.from(
        { length: MAX_REQUESTS_PER_IP * 2 },
        async () => (await (await post({ replay })).json()).error
      )
    );
    expect(codes.filter(code => code === 'wrong_board')).toHaveLength(MAX_REQUESTS_PER_IP);
    expect(codes.filter(code => code === 'rate_limited')).toHaveLength(MAX_REQUESTS_PER_IP);
    expect(await attempts()).toBe(MAX_REQUESTS_PER_IP);
  });

  it('admits exactly the allowed results when verified submissions arrive together', async () => {
    const games = [fastWin, slowWin, loss, otherLoss];
    const responses = await Promise.all(games.map(({ replay }) => post({ replay })));
    expect(responses.map(r => r.status).sort()).toEqual([201, 201, 201, 429]);
    expect(rowCount()).toBe(MAX_SUBMISSIONS_PER_IP);
    expect(await submissions()).toBe(MAX_SUBMISSIONS_PER_IP);
  });

  it.each([false, true])('trusts forwarded addresses only on opt-in (enabled %s)', async trust => {
    if (trust) env.TRUST_FORWARDED_FOR = '1';
    const headers = { 'X-Forwarded-For': `${OTHER}, 10.0.0.1` };
    await post({ ip: null, headers });
    await post({ headers });
    expect(await attempts(OTHER)).toBe(trust ? 1 : 0);
    expect(await attempts('unknown')).toBe(trust ? 0 : 1);
    expect(await attempts()).toBe(1);
  });

  it('scopes the address digest to the UTC board date', async () => {
    await post();
    await expectError(post({ date: '2026-09-15' }), 400, 'wrong_board');
    expect(await attempts()).toBe(1);
    expect(await attempts(IP, '2026-09-15')).toBe(1);
  });
});

// Replace one D1 statement while letting all the others run in SQLite.
function intercept(statement, replacement) {
  env.DB = {
    ...db.DB,
    prepare: sql => (sql === statement ? { bind: replacement } : db.DB.prepare(sql)),
  };
}

describe('transaction failures and retries', () => {
  it.each(['batch', 'counter'])(
    'rolls back the result and submission count on a %s failure',
    async stage => {
      const log = captureErrors();
      const reject = () => Promise.reject(new Error('D1_ERROR: write failed'));
      if (stage === 'batch') env.DB = { ...db.DB, batch: reject };
      else intercept(SQL.bumpIpCount, () => ({ run: reject }));
      await expectError(post(), 503, 'unavailable');
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('request failed'),
        expect.stringContaining('write failed')
      );
      expect(rowCount()).toBe(0);
      expect(await submissions()).toBe(0);
      expect(await attempts()).toBe(1);
    }
  );

  it('keeps the result accepted if the board cannot be read after commit', async () => {
    const log = captureErrors();
    intercept(SQL.betterThan, () => {
      throw new Error('D1_ERROR: read failed');
    });
    const response = await post();
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      accepted: true,
      won: true,
      turns: fastWin.journal.turns,
      rank: null,
      totals: { finished: 0, won: 0 },
    });
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('result stored'),
      expect.stringContaining('read failed')
    );
    expect(rowCount()).toBe(1);
  });

  it('recognizes both direct and wrapped D1 unique violations', async () => {
    const duplicate = new Error('D1_ERROR: UNIQUE constraint failed: results.replay_hash');
    for (const error of [duplicate, new Error('D1_ERROR: DB operation', { cause: duplicate })]) {
      env.DB = { ...db.DB, batch: () => Promise.reject(error) };
      await expectError(post(), 400, 'duplicate');
    }
  });

  it.each([false, true])(
    'handles a raced insert when the recovery lookup finds the row (%s)',
    async found => {
      const first = await post();
      // Simulate a concurrent insert by hiding the committed row on the initial lookup.
      let lookups = 0;
      intercept(SQL.findReplay, (...args) => {
        if (++lookups === 1 || !found) return { first: async () => null };
        return db.DB.prepare(SQL.findReplay).bind(...args);
      });
      const retry = await post();
      if (found) {
        expect(retry.status).toBe(200);
        expect(await retry.json()).toEqual(await first.json());
      } else await expectError(retry, 400, 'duplicate');
      expect(lookups).toBe(2);
      expect(rowCount()).toBe(1);
      expect(await submissions()).toBe(1);
    }
  );
});

describe('routing and browser access', () => {
  it('requires a listed origin and JSON to post, before reading or charging', async () => {
    for (const origin of [null, 'https://evil.example']) {
      const response = await post({ origin });
      await expectError(response, 403, 'forbidden');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
    for (const contentType of [
      null,
      'text/plain;charset=UTF-8',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
    ]) {
      const req = request({ contentType });
      await expectError(handleRequest(req, env), 415, 'invalid_body');
      expect(req.bodyUsed).toBe(false);
    }
    expect(await attempts()).toBe(0);
    expect(await submissions()).toBe(0);
    expect(rowCount()).toBe(0);
    expect((await post({ contentType: 'application/json; charset=utf-8' })).status).toBe(201);
  });

  it('allows preflight for configured origins and JSON headers', async () => {
    const req = new Request(`${BASE}/daily/${BOARD}/results`, {
      method: 'OPTIONS',
      headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' },
    });
    const response = await handleRequest(req, env);
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
  });

  it('keeps GET public with CORS only for configured or default origins', async () => {
    for (const origin of ['http://localhost:3000', 'https://evil.example', null]) {
      const response = await get(BOARD, origin);
      expect(response.status).toBe(200);
      expect(response.headers.get('Vary')).toBe('Origin');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
        origin === 'http://localhost:3000' ? origin : null
      );
    }
    delete env.ALLOWED_ORIGINS;
    for (const origin of [ORIGIN, 'http://localhost:4173']) {
      const response = await get(BOARD, origin);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    }
  });

  it('returns uncached JSON without content sniffing on both success and failure', async () => {
    for (const response of [await get(), await post(), await post({ origin: null })]) {
      expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  it('distinguishes unknown endpoints from wrong methods under a path prefix', async () => {
    const route = (path, method) => handleRequest(new Request(`${BASE}${path}`, { method }), env);
    await expectError(route('/nope'), 404, 'not_found');
    await expectError(route(`/daily/${BOARD}/unknown`), 404, 'not_found');
    await expectError(route(`/daily/${BOARD}`, 'DELETE'), 405, 'method_not_allowed');
    const response = await route(`/api/v1/daily/${BOARD}`);
    expect(response.status).toBe(200);
    expect((await response.json()).date).toBe(BOARD);
  });

  it('reports database outages without exposing database errors', async () => {
    const log = captureErrors();
    intercept(SQL.topWins, () => {
      throw new Error('D1_ERROR: no such table');
    });
    expect(await expectError(get(), 503, 'unavailable')).not.toContain('D1_ERROR');
    expect(log).toHaveBeenCalledOnce();
  });
});
