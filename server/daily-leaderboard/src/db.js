export const LEADERBOARD_LIMIT = 50;

// Accepted results and verification attempts have separate per-board caps.
export const MAX_SUBMISSIONS_PER_IP = 3;

export const MAX_REQUESTS_PER_IP = 12;

export const SQL = {
  // No counter row means zero. COALESCE wraps the scalar subquery itself.
  insertResult: `
    INSERT INTO results
      (date, name, won, drew, turns, attacks, captures, ip_hash, replay_hash, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE COALESCE(
      (SELECT count FROM submissions_per_ip WHERE date = ? AND ip_hash = ?), 0
    ) < ?`,

  totals: `
    SELECT COUNT(*) AS finished, COALESCE(SUM(won), 0) AS won
    FROM results WHERE date = ?`,

  topWins: `
    SELECT name, turns, created_at
    FROM results
    WHERE date = ? AND won = 1
    ORDER BY turns ASC, created_at ASC, id ASC
    LIMIT ?`,

  betterThan: `
    SELECT COUNT(*) AS better
    FROM results
    WHERE date = ? AND won = 1
      AND (turns < ? OR (turns = ? AND (created_at < ? OR (created_at = ? AND id < ?))))`,

  // Conditional writes enforce both caps even when concurrent requests race.
  bumpIpCount: `
    INSERT INTO submissions_per_ip (date, ip_hash, count) VALUES (?, ?, 1)
    ON CONFLICT (date, ip_hash)
    DO UPDATE SET count = submissions_per_ip.count + 1
    WHERE submissions_per_ip.count < ?`,

  bumpRequestCount: `
    INSERT INTO requests_per_ip (date, ip_hash, count) VALUES (?, ?, 1)
    ON CONFLICT (date, ip_hash)
    DO UPDATE SET count = requests_per_ip.count + 1
    WHERE requests_per_ip.count < ?`,

  findReplay: `
    SELECT id, name, won, turns, created_at
    FROM results
    WHERE date = ? AND ip_hash = ? AND replay_hash = ?
    LIMIT 1`,
};

// Only a write that changed a row consumed an allowance.
function changed(result) {
  return Number(result?.meta?.changes ?? 0) > 0;
}

export async function readTotals(db, date) {
  const row = await db.prepare(SQL.totals).bind(date).first();
  return { finished: Number(row?.finished ?? 0), won: Number(row?.won ?? 0) };
}

export async function readTopWins(db, date, limit = LEADERBOARD_LIMIT) {
  const { results } = await db.prepare(SQL.topWins).bind(date, limit).all();
  return (results ?? []).map((row, i) => ({
    rank: i + 1,
    name: row.name,
    turns: Number(row.turns),
    at: row.created_at,
  }));
}

export async function findSubmittedResult(db, date, ipHash, replayHash) {
  const row = await db.prepare(SQL.findReplay).bind(date, ipHash, replayHash).first();
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    won: Number(row.won) === 1,
    turns: Number(row.turns),
    createdAt: row.created_at,
  };
}

export async function chargeRequest(db, date, ipHash, limit = MAX_REQUESTS_PER_IP) {
  return changed(await db.prepare(SQL.bumpRequestCount).bind(date, ipHash, limit).run());
}

// D1 runs the batch atomically. A uniqueness conflict rolls back the count.
export async function insertResult(db, entry, limit = MAX_SUBMISSIONS_PER_IP) {
  const createdAt = entry.createdAt ?? new Date().toISOString();
  const [inserted] = await db.batch([
    db
      .prepare(SQL.insertResult)
      .bind(
        entry.date,
        entry.name,
        entry.won ? 1 : 0,
        entry.drew ? 1 : 0,
        entry.turns,
        entry.attacks,
        entry.captures,
        entry.ipHash,
        entry.replayHash,
        createdAt,
        entry.date,
        entry.ipHash,
        limit
      ),
    db.prepare(SQL.bumpIpCount).bind(entry.date, entry.ipHash, limit),
  ]);

  if (!changed(inserted)) return { accepted: false, id: 0, createdAt };
  return { accepted: true, id: Number(inserted?.meta?.last_row_id ?? 0), createdAt };
}

// Use the same tie breakers as topWins, including id for a timestamp tie.
export async function rankOf(db, date, entry) {
  const row = await db
    .prepare(SQL.betterThan)
    .bind(date, entry.turns, entry.turns, entry.createdAt, entry.createdAt, entry.id)
    .first();
  return Number(row?.better ?? 0) + 1;
}
