import type {
  AiCouncilReport,
  BacktestResult,
  HtFtCode,
  HtFtMatchRecord,
  LockedHtFtPick,
  SyncStatusInfo,
} from "../model/types";

export const HTFT_HISTORY_START = "2026-01-01";
export const HTFT_DEFAULT_THRESHOLD = 0.18;

interface SqliteStatement {
  run: (...params: unknown[]) => unknown;
  get: (...params: unknown[]) => Record<string, unknown> | undefined;
  all: (...params: unknown[]) => Array<Record<string, unknown>>;
}

interface SqliteDb {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
}

interface JsonStoreShape {
  matches: Record<string, HtFtMatchRecord>;
  councils: Record<string, AiCouncilReport>;
  lockedPicks: Record<string, LockedHtFtPick>;
  meta: Record<string, string>;
  backtest: BacktestResult | null;
}

let sqliteInstance: SqliteDb | null = null;
let initPromise: Promise<void> | null = null;
let useJsonFallback = false;
let memoryJsonStore: JsonStoreShape = {
  matches: {},
  councils: {},
  lockedPicks: {},
  meta: {},
  backtest: null,
};

let nodeFs: typeof import("node:fs") | null = null;
let nodePath: typeof import("node:path") | null = null;

async function loadNodeFs(): Promise<void> {
  if (nodeFs && nodePath) return;
  try {
    const fsSpec = "node:" + "fs";
    const pathSpec = "node:" + "path";
    nodeFs = (await import(/* @vite-ignore */ fsSpec)) as typeof import("node:fs");
    nodePath = (await import(/* @vite-ignore */ pathSpec)) as typeof import("node:path");
  } catch {
    nodeFs = null;
    nodePath = null;
  }
}

function getDataDir(): string | null {
  if (!nodeFs || !nodePath || typeof process?.cwd !== "function") return null;
  const dir = nodePath.resolve(process.cwd(), ".data");
  try {
    if (!nodeFs.existsSync(dir)) {
      nodeFs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  } catch {
    return null;
  }
}

function loadJsonFallback(): void {
  const dir = getDataDir();
  if (!dir || !nodeFs || !nodePath) return;
  const file = nodePath.join(dir, "htft-store.json");
  try {
    if (nodeFs.existsSync(file)) {
      const raw = nodeFs.readFileSync(file, "utf-8");
      const parsed = JSON.parse(raw) as Partial<JsonStoreShape>;
      memoryJsonStore = {
        matches: parsed.matches ?? {},
        councils: parsed.councils ?? {},
        lockedPicks: parsed.lockedPicks ?? {},
        meta: parsed.meta ?? {},
        backtest: parsed.backtest ?? null,
      };
    }
  } catch {
    // Keep clean in-memory store if file unreadable
  }
}

function flushJsonFallback(): void {
  if (!useJsonFallback || !nodeFs || !nodePath) return;
  const dir = getDataDir();
  if (!dir) return;
  const file = nodePath.join(dir, "htft-store.json");
  try {
    const tmp = `${file}.tmp`;
    nodeFs.writeFileSync(tmp, JSON.stringify(memoryJsonStore), "utf-8");
    nodeFs.renameSync(tmp, file);
  } catch {
    // Read-only filesystem: keep state in memory
  }
}

async function ensureInit(): Promise<void> {
  if (sqliteInstance || useJsonFallback) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await loadNodeFs();
      const dir = getDataDir();
      if (!dir || !nodePath) {
        throw new Error("Filesystem unavailable");
      }
      const sqliteSpec = "node:" + "sqlite";
      const sqliteMod = (await import(/* @vite-ignore */ sqliteSpec)) as {
        DatabaseSync: new (path: string) => SqliteDb;
      };
      const dbPath = nodePath.join(dir, "htft.sqlite");
      const db = new sqliteMod.DatabaseSync(dbPath);
      db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS htft_matches (
          event_id TEXT PRIMARY KEY,
          date_zagreb TEXT NOT NULL,
          kickoff_iso TEXT NOT NULL,
          league_slug TEXT NOT NULL,
          league_name TEXT NOT NULL,
          home_team_id TEXT NOT NULL,
          home_team_name TEXT NOT NULL,
          away_team_id TEXT NOT NULL,
          away_team_name TEXT NOT NULL,
          status_kind TEXT NOT NULL,
          status_detail TEXT NOT NULL,
          ht_home INTEGER,
          ht_away INTEGER,
          sh_home INTEGER,
          sh_away INTEGER,
          ft_home_90 INTEGER,
          ft_away_90 INTEGER,
          ht_known INTEGER NOT NULL DEFAULT 0,
          summary_fetched INTEGER NOT NULL DEFAULT 0,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_htft_matches_date ON htft_matches(date_zagreb);
        CREATE INDEX IF NOT EXISTS idx_htft_matches_kickoff ON htft_matches(kickoff_iso);
        CREATE INDEX IF NOT EXISTS idx_htft_matches_teams ON htft_matches(home_team_id, away_team_id);

        CREATE TABLE IF NOT EXISTS htft_council (
          event_id TEXT PRIMARY KEY,
          payload_json TEXT NOT NULL,
          created_at_iso TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS htft_locked_picks (
          event_id TEXT PRIMARY KEY,
          date_zagreb TEXT NOT NULL,
          kickoff_iso TEXT NOT NULL,
          league_slug TEXT NOT NULL,
          league_name TEXT NOT NULL,
          home_team_name TEXT NOT NULL,
          away_team_name TEXT NOT NULL,
          picked_code TEXT NOT NULL,
          picked_prob REAL NOT NULL,
          confidence_pct REAL NOT NULL,
          locked_at_iso TEXT NOT NULL,
          actual_code TEXT,
          actual_score_ht TEXT,
          actual_score_ft90 TEXT,
          outcome TEXT NOT NULL DEFAULT 'pending',
          graded_at_iso TEXT
        );

        CREATE TABLE IF NOT EXISTS htft_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
      sqliteInstance = db;
    } catch {
      useJsonFallback = true;
      loadJsonFallback();
    }
  })();

  await initPromise;
}

function rowToMatch(r: Record<string, unknown>): HtFtMatchRecord {
  const numOrNull = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;
  return {
    eventId: String(r["event_id"] ?? ""),
    dateZagreb: String(r["date_zagreb"] ?? ""),
    kickoffIso: String(r["kickoff_iso"] ?? ""),
    leagueSlug: String(r["league_slug"] ?? ""),
    leagueName: String(r["league_name"] ?? ""),
    homeTeamId: String(r["home_team_id"] ?? ""),
    homeTeamName: String(r["home_team_name"] ?? ""),
    awayTeamId: String(r["away_team_id"] ?? ""),
    awayTeamName: String(r["away_team_name"] ?? ""),
    statusKind: String(r["status_kind"] ?? "other") as HtFtMatchRecord["statusKind"],
    statusDetail: String(r["status_detail"] ?? ""),
    htHome: numOrNull(r["ht_home"]),
    htAway: numOrNull(r["ht_away"]),
    shHome: numOrNull(r["sh_home"]),
    shAway: numOrNull(r["sh_away"]),
    ftHome90: numOrNull(r["ft_home_90"]),
    ftAway90: numOrNull(r["ft_away_90"]),
    htKnown: Number(r["ht_known"] ?? 0) === 1,
    summaryFetched: Number(r["summary_fetched"] ?? 0) === 1,
    updatedAtIso: String(r["updated_at_iso"] ?? ""),
  };
}

function rowToLockedPick(r: Record<string, unknown>): LockedHtFtPick {
  return {
    eventId: String(r["event_id"] ?? ""),
    dateZagreb: String(r["date_zagreb"] ?? ""),
    kickoffIso: String(r["kickoff_iso"] ?? ""),
    leagueSlug: String(r["league_slug"] ?? ""),
    leagueName: String(r["league_name"] ?? ""),
    homeTeamName: String(r["home_team_name"] ?? ""),
    awayTeamName: String(r["away_team_name"] ?? ""),
    pickedCode: String(r["picked_code"] ?? "1/1") as HtFtCode,
    pickedProb: Number(r["picked_prob"] ?? 0),
    confidencePct: Number(r["confidence_pct"] ?? 0),
    lockedAtIso: String(r["locked_at_iso"] ?? ""),
    actualCode: r["actual_code"] ? (String(r["actual_code"]) as HtFtCode) : null,
    actualScoreHt: r["actual_score_ht"] ? String(r["actual_score_ht"]) : null,
    actualScoreFt90: r["actual_score_ft90"] ? String(r["actual_score_ft90"]) : null,
    outcome: String(r["outcome"] ?? "pending") as LockedHtFtPick["outcome"],
    gradedAtIso: r["graded_at_iso"] ? String(r["graded_at_iso"]) : null,
  };
}

export async function upsertMatches(records: HtFtMatchRecord[]): Promise<void> {
  if (records.length === 0) return;
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    for (const rec of records) {
      const prev = memoryJsonStore.matches[rec.eventId];
      if (prev && prev.summaryFetched && !rec.summaryFetched && prev.htKnown) {
        memoryJsonStore.matches[rec.eventId] = {
          ...prev,
          statusKind: rec.statusKind,
          statusDetail: rec.statusDetail,
          updatedAtIso: rec.updatedAtIso,
        };
      } else {
        memoryJsonStore.matches[rec.eventId] = rec;
      }
    }
    flushJsonFallback();
    return;
  }

  const stmt = sqliteInstance.prepare(`
    INSERT INTO htft_matches (
      event_id, date_zagreb, kickoff_iso, league_slug, league_name,
      home_team_id, home_team_name, away_team_id, away_team_name,
      status_kind, status_detail, ht_home, ht_away, sh_home, sh_away,
      ft_home_90, ft_away_90, ht_known, summary_fetched, updated_at_iso
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )
    ON CONFLICT(event_id) DO UPDATE SET
      date_zagreb = excluded.date_zagreb,
      kickoff_iso = excluded.kickoff_iso,
      home_team_name = excluded.home_team_name,
      away_team_name = excluded.away_team_name,
      league_slug = CASE
        WHEN htft_matches.summary_fetched = 1 AND htft_matches.league_slug LIKE '%.%' THEN htft_matches.league_slug
        WHEN excluded.league_slug != '' AND excluded.league_slug != 'all' AND excluded.league_slug != 'regular-season' THEN excluded.league_slug
        ELSE htft_matches.league_slug
      END,
      league_name = CASE
        WHEN htft_matches.summary_fetched = 1 AND htft_matches.league_slug LIKE '%.%' THEN htft_matches.league_name
        WHEN excluded.league_name != '' AND excluded.league_name != 'Regular Season' THEN excluded.league_name
        ELSE htft_matches.league_name
      END,
      status_kind = excluded.status_kind,
      status_detail = excluded.status_detail,
      ht_home = CASE WHEN excluded.summary_fetched = 1 THEN excluded.ht_home ELSE COALESCE(excluded.ht_home, htft_matches.ht_home) END,
      ht_away = CASE WHEN excluded.summary_fetched = 1 THEN excluded.ht_away ELSE COALESCE(excluded.ht_away, htft_matches.ht_away) END,
      sh_home = CASE WHEN excluded.summary_fetched = 1 THEN excluded.sh_home ELSE COALESCE(excluded.sh_home, htft_matches.sh_home) END,
      sh_away = CASE WHEN excluded.summary_fetched = 1 THEN excluded.sh_away ELSE COALESCE(excluded.sh_away, htft_matches.sh_away) END,
      ft_home_90 = CASE WHEN excluded.summary_fetched = 1 THEN excluded.ft_home_90 ELSE COALESCE(excluded.ft_home_90, htft_matches.ft_home_90) END,
      ft_away_90 = CASE WHEN excluded.summary_fetched = 1 THEN excluded.ft_away_90 ELSE COALESCE(excluded.ft_away_90, htft_matches.ft_away_90) END,
      ht_known = CASE WHEN excluded.summary_fetched = 1 THEN excluded.ht_known ELSE MAX(excluded.ht_known, htft_matches.ht_known) END,
      summary_fetched = MAX(excluded.summary_fetched, htft_matches.summary_fetched),
      updated_at_iso = excluded.updated_at_iso
  `);

  sqliteInstance.exec("BEGIN");
  try {
    for (const r of records) {
      stmt.run(
        r.eventId,
        r.dateZagreb,
        r.kickoffIso,
        r.leagueSlug,
        r.leagueName,
        r.homeTeamId,
        r.homeTeamName,
        r.awayTeamId,
        r.awayTeamName,
        r.statusKind,
        r.statusDetail,
        r.htHome,
        r.htAway,
        r.shHome,
        r.shAway,
        r.ftHome90,
        r.ftAway90,
        r.htKnown ? 1 : 0,
        r.summaryFetched ? 1 : 0,
        r.updatedAtIso,
      );
    }
    sqliteInstance.exec("COMMIT");
  } catch (err) {
    sqliteInstance.exec("ROLLBACK");
    throw err;
  }
}

export async function getMatchById(eventId: string): Promise<HtFtMatchRecord | null> {
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    return memoryJsonStore.matches[eventId] ?? null;
  }
  const row = sqliteInstance.prepare("SELECT * FROM htft_matches WHERE event_id = ?").get(eventId);
  return row ? rowToMatch(row) : null;
}

export async function getMatchesByDates(dates: string[]): Promise<HtFtMatchRecord[]> {
  if (dates.length === 0) return [];
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    const set = new Set(dates);
    return Object.values(memoryJsonStore.matches)
      .filter((m) => set.has(m.dateZagreb))
      .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso));
  }
  const placeholders = dates.map(() => "?").join(",");
  const rows = sqliteInstance
    .prepare(
      `SELECT * FROM htft_matches WHERE date_zagreb IN (${placeholders}) ORDER BY kickoff_iso ASC`,
    )
    .all(...dates);
  return rows.map(rowToMatch);
}

export async function getFinishedMatchesSince(fromDateZagreb: string): Promise<HtFtMatchRecord[]> {
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    return Object.values(memoryJsonStore.matches)
      .filter((m) => m.statusKind === "finished" && m.dateZagreb >= fromDateZagreb)
      .sort((a, b) => a.kickoffIso.localeCompare(b.kickoffIso));
  }
  const rows = sqliteInstance
    .prepare(
      `SELECT * FROM htft_matches
       WHERE status_kind = 'finished' AND date_zagreb >= ?
       ORDER BY kickoff_iso ASC`,
    )
    .all(fromDateZagreb);
  return rows.map(rowToMatch);
}

export async function getMeta(key: string): Promise<string | null> {
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    return memoryJsonStore.meta[key] ?? null;
  }
  const row = sqliteInstance.prepare("SELECT value FROM htft_meta WHERE key = ?").get(key);
  return row ? String(row["value"]) : null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    memoryJsonStore.meta[key] = value;
    flushJsonFallback();
    return;
  }
  sqliteInstance
    .prepare(
      `INSERT INTO htft_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value);
}

export async function getCouncilByEventId(eventId: string): Promise<AiCouncilReport | null> {
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    return memoryJsonStore.councils[eventId] ?? null;
  }
  const row = sqliteInstance
    .prepare("SELECT payload_json FROM htft_council WHERE event_id = ?")
    .get(eventId);
  if (!row) return null;
  try {
    const parsed = JSON.parse(String(row["payload_json"])) as AiCouncilReport;
    return parsed.status === "ok" ? parsed : null;
  } catch {
    return null;
  }
}

export async function getCouncilsByEventIds(
  eventIds: string[],
): Promise<Map<string, AiCouncilReport>> {
  const map = new Map<string, AiCouncilReport>();
  if (eventIds.length === 0) return map;
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    for (const id of eventIds) {
      const hit = memoryJsonStore.councils[id];
      if (hit && hit.status === "ok") map.set(id, hit);
    }
    return map;
  }
  const placeholders = eventIds.map(() => "?").join(",");
  const rows = sqliteInstance
    .prepare(`SELECT event_id, payload_json FROM htft_council WHERE event_id IN (${placeholders})`)
    .all(...eventIds);
  for (const r of rows) {
    try {
      const parsed = JSON.parse(String(r["payload_json"])) as AiCouncilReport;
      if (parsed.status === "ok") {
        map.set(String(r["event_id"]), parsed);
      }
    } catch {
      // Ignore malformed JSON row
    }
  }
  return map;
}

export async function saveCouncilReport(report: AiCouncilReport): Promise<void> {
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    memoryJsonStore.councils[report.eventId] = report;
    flushJsonFallback();
    return;
  }
  sqliteInstance
    .prepare(
      `INSERT INTO htft_council (event_id, payload_json, created_at_iso) VALUES (?, ?, ?)
       ON CONFLICT(event_id) DO UPDATE SET payload_json = excluded.payload_json, created_at_iso = excluded.created_at_iso`,
    )
    .run(report.eventId, JSON.stringify(report), report.createdAtIso);
}

export async function upsertLockedPick(pick: LockedHtFtPick): Promise<void> {
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    memoryJsonStore.lockedPicks[pick.eventId] = pick;
    flushJsonFallback();
    return;
  }
  sqliteInstance
    .prepare(
      `INSERT INTO htft_locked_picks (
         event_id, date_zagreb, kickoff_iso, league_slug, league_name,
         home_team_name, away_team_name, picked_code, picked_prob,
         confidence_pct, locked_at_iso, actual_code, actual_score_ht,
         actual_score_ft90, outcome, graded_at_iso
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(event_id) DO UPDATE SET
         actual_code = excluded.actual_code,
         actual_score_ht = excluded.actual_score_ht,
         actual_score_ft90 = excluded.actual_score_ft90,
         outcome = excluded.outcome,
         graded_at_iso = excluded.graded_at_iso`,
    )
    .run(
      pick.eventId,
      pick.dateZagreb,
      pick.kickoffIso,
      pick.leagueSlug,
      pick.leagueName,
      pick.homeTeamName,
      pick.awayTeamName,
      pick.pickedCode,
      pick.pickedProb,
      pick.confidencePct,
      pick.lockedAtIso,
      pick.actualCode,
      pick.actualScoreHt,
      pick.actualScoreFt90,
      pick.outcome,
      pick.gradedAtIso,
    );
}

export async function getAllLockedPicks(): Promise<LockedHtFtPick[]> {
  await ensureInit();
  if (useJsonFallback || !sqliteInstance) {
    return Object.values(memoryJsonStore.lockedPicks).sort((a, b) =>
      b.kickoffIso.localeCompare(a.kickoffIso),
    );
  }
  const rows = sqliteInstance
    .prepare("SELECT * FROM htft_locked_picks ORDER BY kickoff_iso DESC")
    .all();
  return rows.map(rowToLockedPick);
}

export async function saveBacktestResult(res: BacktestResult): Promise<void> {
  await setMeta("backtest_latest", JSON.stringify(res));
  await setMeta("active_threshold", String(res.calibratedThreshold));
}

export async function getStoredBacktestResult(): Promise<BacktestResult | null> {
  const raw = await getMeta("backtest_latest");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as BacktestResult;
  } catch {
    return null;
  }
}

export async function getSyncStatusInfo(): Promise<SyncStatusInfo> {
  await ensureInit();
  const cursor = (await getMeta("history_cursor_date")) ?? HTFT_HISTORY_START;
  const completeThrough = (await getMeta("history_complete_through")) ?? "";
  const lastDaily = await getMeta("last_daily_refresh_iso");
  const thresholdRaw = await getMeta("active_threshold");
  const activeThreshold = thresholdRaw ? Number(thresholdRaw) : HTFT_DEFAULT_THRESHOLD;

  let totalStoredMatches = 0;
  let finishedWithHtCount = 0;
  if (useJsonFallback || !sqliteInstance) {
    const all = Object.values(memoryJsonStore.matches);
    totalStoredMatches = all.length;
    finishedWithHtCount = all.filter((m) => m.statusKind === "finished" && m.htKnown).length;
  } else {
    const r1 = sqliteInstance.prepare("SELECT COUNT(*) AS c FROM htft_matches").get();
    const r2 = sqliteInstance
      .prepare(
        "SELECT COUNT(*) AS c FROM htft_matches WHERE status_kind = 'finished' AND ht_known = 1",
      )
      .get();
    totalStoredMatches = Number(r1?.["c"] ?? 0);
    finishedWithHtCount = Number(r2?.["c"] ?? 0);
  }

  return {
    historyStartDate: HTFT_HISTORY_START,
    historyCursorDate: cursor,
    historyCompleteThroughDate: completeThrough,
    totalStoredMatches,
    finishedWithHtCount,
    lastDailyRefreshIso: lastDaily,
    activeThreshold: Number.isFinite(activeThreshold) ? activeThreshold : HTFT_DEFAULT_THRESHOLD,
  };
}
