# Daily Conquest leaderboard (Cloudflare Worker + D1)

The Worker reconstructs the UTC board, checks each human move and reproduces the
seeded opponents with `ai_default`. It computes the score from the verified
journal. A loss freezes at elimination, even if the player watches the bots
finish. Every move in that continuation still has to match.

## API

The game reads the Worker's base URL from `VITE_DAILY_LEADERBOARD_URL` at build time.

### `GET /daily/{YYYY-MM-DD}`

```json
{
  "date": "2026-09-16",
  "entries": [{ "rank": 1, "name": "Ivan", "turns": 14, "at": "2026-09-16T09:41:02.113Z" }],
  "totals": { "finished": 37, "won": 12 }
}
```

Top 50 **wins**, fewest human turns first, earliest submission breaking a tie.
Losses and draws count toward `totals.finished`. Closed boards remain readable.

### `POST /daily/{YYYY-MM-DD}/results`

Send the full game recording. The example abbreviates its config and actions.

```json
{ "version": 1, "name": "Ivan", "replay": { "version": 2, "config": {}, "actions": [] } }
```

A new result returns `201`.

```json
{ "accepted": true, "won": true, "turns": 14, "rank": 1, "totals": { "finished": 38, "won": 13 } }
```

`rank` is `null` for a loss or a draw.

Retrying the same board and replay from the same address with the same
normalized name returns `200` and the current rank without another insert.
A different name on that retry gets `400 duplicate`.

### Errors

All errors are `{ "error": "<code>", "message": "<player-readable>" }`.

| Status | Code                 | Meaning                                                                  |
| ------ | -------------------- | ------------------------------------------------------------------------ |
| 400    | `invalid_body`       | Malformed date, bad JSON, JSON nested >32 deep, wrong `version`          |
| 400    | `name_rejected`      | Name fails the length/charset rules                                      |
| 400    | `name_blocked`       | Name is well formed but reserved or on the blocklist                     |
| 400    | `wrong_board`        | Replay is not this date's board (seed, size, or a handicap)              |
| 400    | `unverifiable`       | Illegal human move, edited opponent turn, or a torn replay               |
| 400    | `not_finished`       | The game was abandoned rather than finished                              |
| 400    | `duplicate`          | Someone at this address already posted this replay under another name    |
| 400    | `date_closed`        | Not today's or yesterday's board (UTC)                                   |
| 403    | `forbidden`          | POST without a listed `Origin` header                                    |
| 415    | `invalid_body`       | POST whose `Content-Type` is not `application/json`                      |
| 400    | `invalid_body`       | Body over 64 KB, or with no `Content-Length` at all (bytes, not chars)   |
| 429    | `rate_limited`       | 12 submission attempts, or 3 accepted results, already from this address |
| 404    | `not_found`          | No such endpoint                                                         |
| 405    | `method_not_allowed` | Wrong verb for the route                                                 |
| 503    | `unavailable`        | Database error, or `IP_SALT` is not configured                           |

The browser uses `LEADERBOARD_MESSAGES` in `src/game/dailyLeaderboard.js`.
Unknown codes fall back to a single line of server copy up to 200 characters,
or a generic rate-limit or server error for `429` and `5xx`.

### Validation and browser access

The browser and Worker both use `src/game/dailySubmission.js` for the envelope
version and name rules. The Worker validates submissions again. It normalizes
names to NFC, collapses whitespace and requires 1–16 letters, digits, spaces,
underscores or hyphens with a visible letter or digit. The server alone checks
reserved names and blocked terms in `src/names.js`.

`GET` is public. Only listed origins receive `Access-Control-Allow-Origin`.
`OPTIONS` returns `204` with preflight headers. Since simple cross-origin
requests can reach a handler even when the page cannot read the response,
`POST` requires a listed `Origin` and `application/json` before reading the body.
Non-browser callers can supply their own origin. Size, depth, verification
and rate limits apply to every caller.

### Rate limits

Conditional SQL writes enforce both limits per UTC board and address.

| Counter              | Cap | Charged                          | Bounds            |
| -------------------- | --- | -------------------------------- | ----------------- |
| `requests_per_ip`    | 12  | before the replay is verified    | CPU spend         |
| `submissions_per_ip` | 3   | by the insert, in the same batch | rows on the board |

Malformed submissions and disallowed origins or names cost no attempt.
Failed verification and retries count as attempts. D1 commits a result and
its submission count in one batch.

## Stored data and limitations

Each row stores date, time, display name, verified win and draw flags, turns,
attacks, captures and two SHA-256 digests. The address digest includes a secret
salt and board date (`${IP_SALT}:${date}:${address}`). The replay digest covers
the date, board fields in a stable order and actions, excluding metadata such
as timestamps. The database stores neither the replay nor the raw address.

The browser uses `localStorage` to score the first completed attempt. A player
can still practice offline and submit a better run. The blocklist also requires
manual oversight. To remove an offending entry, substitute its row id.

```sh
npx wrangler d1 execute dicewars-daily --remote \
  --command "DELETE FROM results WHERE id = 123"
```

## Deploy

Run the following commands from `server/daily-leaderboard/`. This directory has
its own `package.json` for Wrangler.

```sh
npm install
npx wrangler login
npx wrangler d1 create dicewars-daily
```

Copy the returned id into `database_id` in `wrangler.toml`. Check that
`ALLOWED_ORIGINS` includes the deployed game’s origin, `https://dicewars.cc`. Apply the schema
(safe to rerun), set a long random secret and deploy.

```sh
npm run migrate
openssl rand -hex 32              # enter this value at the secret prompt
npx wrangler secret put IP_SALT
npm run deploy
```

After raising the [CPU budget](#cost-and-limits), set the GitHub repository
variable to the printed Worker URL without a trailing slash. The Pages build
passes this to Vite. Leaving the variable unset keeps daily results local.

```sh
gh variable set DAILY_LEADERBOARD_URL --body "https://dicewars-daily-leaderboard.<subdomain>.workers.dev"
```

### Deploy order

Wrangler bundles the game modules by relative import. Deploy the Worker
before or alongside Pages when changing shared rules, scores or submissions.
An older verifier may reject legitimate games. The shared dependencies include

- `src/engine/` and `src/utils/config.js`
- `src/ai/ai_default.js` and `src/ai/randomAttack.js`
- `src/game/dailyChallenge.js`, `src/game/dailySubmission.js`, `src/game/matchJournal.js` and `src/game/verifyDailyReplay.js`
- `src/arena/replayFormat.js`

Bump `DAILY_VERSION` for intentional board changes so different recipes receive
distinct identifiers.

### Local development

```sh
npm run dev              # wrangler dev on http://localhost:8787
npm run migrate:local    # apply the schema to the local D1
```

Without `CF-Connecting-IP`, local requests share the `unknown` rate limit bucket.
To test per-address limits locally, put these values in a git-ignored
`.dev.vars` file. **Leave `TRUST_FORWARDED_FOR` unset in production.** A caller
can choose any `X-Forwarded-For` header.

```sh
IP_SALT="local-dev-salt"
TRUST_FORWARDED_FOR="1"
```

### Cost and limits

Before enabling `DAILY_LEADERBOARD_URL`, move the Worker to Workers Paid and
uncomment `[limits]` and `cpu_ms` in `wrangler.toml`. Long spectated games can
exceed the 10 ms CPU budget used for the original deployment plan. Historical
M-series Mac measurements were 1.6 ms median for a typical game and 6.5 ms
median / 10.4 ms p90 for 840 actions over 215 turns. Check deployed CPU usage
when changing the verifier.

## Tests

From the repository root, run

```sh
npx vitest run tests/server tests/game/dailyLeaderboard.test.js
```

The server tests play real games with `GameController` and exercise production
SQL against in-memory SQLite. The D1 stand-in serializes batches on one
connection. These tests check SQL predicates and rollback. They cannot
reproduce live D1 concurrency or measure deployed CPU time.
