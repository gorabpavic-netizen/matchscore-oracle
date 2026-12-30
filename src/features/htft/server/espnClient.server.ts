import type { HtFtMatchRecord, MatchStatusKind } from "../model/types";

const ESPN_SCOREBOARD_BASE =
  "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard";
const ESPN_SUMMARY_BASE =
  "https://site.api.espn.com/apis/site/v2/sports/soccer";

const REQUEST_TIMEOUT_MS = 12_000;
const MAX_RETRIES = 2;

type CacheEntry = { data: unknown; expiresAt: number };
const memoryCache = new Map<string, CacheEntry>();

export function formatZagrebDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Zagreb",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function addDaysYmd(ymd: string, delta: number): string {
  const [yStr, mStr, dStr] = ymd.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function toEspnDateParam(ymd: string): string {
  return ymd.replaceAll("-", "");
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry(
  url: string,
  ttlMs: number,
): Promise<unknown> {
  const now = Date.now();
  const cached = memoryCache.get(url);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Accept: "application/json",
          "User-Agent": "ScoreOracle-HTFT/1.0",
        },
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`ESPN HTTP ${res.status}`);
        if (attempt < MAX_RETRIES) {
          await sleep(450 * (attempt + 1));
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) {
        throw new Error(`ESPN HTTP ${res.status}`);
      }
      const data: unknown = await res.json();
      if (memoryCache.size > 500) {
        for (const [k, v] of memoryCache) {
          if (v.expiresAt <= Date.now()) memoryCache.delete(k);
        }
      }
      memoryCache.set(url, { data, expiresAt: Date.now() + ttlMs });
      return data;
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES) {
        await sleep(450 * (attempt + 1));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("ESPN fetch failed");
}

export function classifyEspnStatus(statusObj: unknown): {
  kind: MatchStatusKind;
  detail: string;
} {
  const s = asObj(statusObj);
  const t = asObj(s?.["type"]);
  const name = String(t?.["name"] ?? "").toUpperCase();
  const state = String(t?.["state"] ?? "").toLowerCase();
  const completed = Boolean(t?.["completed"]);
  const detail = String(t?.["shortDetail"] ?? t?.["description"] ?? name ?? "");

  if (
    name.includes("POSTPONED") ||
    name.includes("DELAYED") ||
    name.includes("SUSPENDED")
  ) {
    return { kind: "postponed", detail: detail || "Odgođeno" };
  }
  if (
    name.includes("CANCELED") ||
    name.includes("CANCELLED") ||
    name.includes("ABANDONED")
  ) {
    return { kind: "canceled", detail: detail || "Otkazano" };
  }
  if (
    completed ||
    state === "post" ||
    name === "STATUS_FULL_TIME" ||
    name === "STATUS_FINAL" ||
    name === "STATUS_FINAL_AET" ||
    name === "STATUS_FINAL_PEN"
  ) {
    return { kind: "finished", detail: detail || "FT" };
  }
  if (
    state === "in" ||
    name.includes("IN_PROGRESS") ||
    name.includes("HALFTIME")
  ) {
    return { kind: "live", detail: detail || "Uživo" };
  }
  if (state === "pre" || name.includes("SCHEDULED")) {
    return { kind: "scheduled", detail: detail || "Najavljeno" };
  }
  return { kind: "other", detail };
}

function extractUidLeagueId(uid: unknown): string {
  const s = String(uid ?? "");
  const m = /~l:(\d+)~/.exec(s);
  return m?.[1] ?? "";
}

function cleanLeagueFromSeasonSlug(
  seasonSlug: string,
  uidLeagueId: string,
): { slug: string; name: string } {
  const cleaned = seasonSlug.replace(/^\d{4}(?:-\d{2,4})?-/, "");
  const isGeneric =
    !cleaned ||
    cleaned === "regular-season" ||
    cleaned === "season" ||
    cleaned === "league";
  if (isGeneric) {
    return {
      slug: uidLeagueId ? `league-${uidLeagueId}` : "all",
      name: uidLeagueId ? `Liga #${uidLeagueId}` : "Ostale lige",
    };
  }
  const words = cleaned
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return {
    slug: uidLeagueId ? `${cleaned}::${uidLeagueId}` : cleaned,
    name: words.join(" ") || seasonSlug,
  };
}

export function parseScoreboardResponse(raw: unknown): HtFtMatchRecord[] {
  const root = asObj(raw);
  const events = asArr(root?.["events"]);
  const nowIso = new Date().toISOString();
  const seen = new Set<string>();
  const out: HtFtMatchRecord[] = [];

  for (const evRaw of events) {
    const ev = asObj(evRaw);
    if (!ev) continue;
    const eventId = String(ev["id"] ?? "").trim();
    if (!eventId || seen.has(eventId)) continue;

    const comp = asObj(asArr(ev["competitions"])[0]);
    if (!comp) continue;

    const competitors = asArr(comp["competitors"])
      .map(asObj)
      .filter((x): x is Record<string, unknown> => x !== null);
    const homeComp =
      competitors.find((c) => c["homeAway"] === "home") ?? competitors[0];
    const awayComp =
      competitors.find((c) => c["homeAway"] === "away") ?? competitors[1];
    if (!homeComp || !awayComp) continue;

    const homeTeam = asObj(homeComp["team"]);
    const awayTeam = asObj(awayComp["team"]);
    const homeTeamId = String(homeTeam?.["id"] ?? homeComp["id"] ?? "").trim();
    const awayTeamId = String(awayTeam?.["id"] ?? awayComp["id"] ?? "").trim();
    const homeTeamName = String(
      homeTeam?.["displayName"] ??
        homeTeam?.["name"] ??
        homeTeam?.["shortDisplayName"] ??
        homeComp["displayName"] ??
        homeComp["name"] ??
        "",
    ).trim();
    const awayTeamName = String(
      awayTeam?.["displayName"] ??
        awayTeam?.["name"] ??
        awayTeam?.["shortDisplayName"] ??
        awayComp["displayName"] ??
        awayComp["name"] ??
        "",
    ).trim();
    if (!homeTeamId || !awayTeamId || !homeTeamName || !awayTeamName) continue;

    const kickoffIso = String(comp["date"] ?? ev["date"] ?? "").trim();
    if (!kickoffIso) continue;
    const kickoffDate = new Date(kickoffIso);
    if (Number.isNaN(kickoffDate.getTime())) continue;
    const dateZagreb = formatZagrebDate(kickoffDate);

    const status = classifyEspnStatus(comp["status"] ?? ev["status"]);
    const seasonObj = asObj(ev["season"]);
    const seasonSlug = String(seasonObj?.["slug"] ?? "");
    const uidLeagueId = extractUidLeagueId(ev["uid"]);
    const leagueGuess = cleanLeagueFromSeasonSlug(seasonSlug, uidLeagueId);

    // On scoreboard, linescores are usually null; read them only if explicitly populated with >= 2 halves.
    const homeLines = asArr(homeComp["linescores"]);
    const awayLines = asArr(awayComp["linescores"]);
    let htHome: number | null = null;
    let htAway: number | null = null;
    let shHome: number | null = null;
    let shAway: number | null = null;
    let ftHome90: number | null = null;
    let ftAway90: number | null = null;
    let htKnown = false;

    if (
      status.kind === "finished" &&
      homeLines.length >= 2 &&
      awayLines.length >= 2
    ) {
      const h1 = Number(
        asObj(homeLines[0])?.["displayValue"] ?? asObj(homeLines[0])?.["value"],
      );
      const h2 = Number(
        asObj(homeLines[1])?.["displayValue"] ?? asObj(homeLines[1])?.["value"],
      );
      const a1 = Number(
        asObj(awayLines[0])?.["displayValue"] ?? asObj(awayLines[0])?.["value"],
      );
      const a2 = Number(
        asObj(awayLines[1])?.["displayValue"] ?? asObj(awayLines[1])?.["value"],
      );
      if (
        Number.isInteger(h1) &&
        h1 >= 0 &&
        Number.isInteger(h2) &&
        h2 >= 0 &&
        Number.isInteger(a1) &&
        a1 >= 0 &&
        Number.isInteger(a2) &&
        a2 >= 0
      ) {
        htHome = h1;
        htAway = a1;
        shHome = h2;
        shAway = a2;
        ftHome90 = h1 + h2;
        ftAway90 = a1 + a2;
        htKnown = true;
      }
    }

    seen.add(eventId);
    out.push({
      eventId,
      dateZagreb,
      kickoffIso,
      leagueSlug: leagueGuess.slug,
      leagueName: leagueGuess.name,
      homeTeamId,
      homeTeamName,
      awayTeamId,
      awayTeamName,
      statusKind: status.kind,
      statusDetail: status.detail,
      htHome,
      htAway,
      shHome,
      shAway,
      ftHome90,
      ftAway90,
      htKnown,
      summaryFetched: false,
      updatedAtIso: nowIso,
    });
  }

  return out;
}

export function parseSummaryHalftimeAndLeague(
  raw: unknown,
  base: HtFtMatchRecord,
): HtFtMatchRecord {
  const root = asObj(raw);
  const header = asObj(root?.["header"]);
  const leagueObj = asObj(header?.["league"]);
  const leagueSlug =
    String(leagueObj?.["slug"] ?? base.leagueSlug ?? "all").trim() ||
    base.leagueSlug;
  const leagueName =
    String(leagueObj?.["name"] ?? base.leagueName ?? "").trim() ||
    base.leagueName;

  const comp = asObj(asArr(header?.["competitions"])[0]);
  const status = comp
    ? classifyEspnStatus(comp["status"])
    : { kind: base.statusKind, detail: base.statusDetail };
  const competitors = comp
    ? asArr(comp["competitors"])
        .map(asObj)
        .filter((x): x is Record<string, unknown> => x !== null)
    : [];
  const homeComp =
    competitors.find((c) => c["homeAway"] === "home") ?? competitors[0];
  const awayComp =
    competitors.find((c) => c["homeAway"] === "away") ?? competitors[1];

  const homeTeamId = String(
    asObj(homeComp?.["team"])?.["id"] ?? base.homeTeamId,
  );
  const awayTeamId = String(
    asObj(awayComp?.["team"])?.["id"] ?? base.awayTeamId,
  );

  let htHome: number | null = null;
  let htAway: number | null = null;
  let shHome: number | null = null;
  let shAway: number | null = null;
  let ftHome90: number | null = null;
  let ftAway90: number | null = null;
  let htKnown = false;

  if (status.kind === "finished" && homeComp && awayComp) {
    // 1) Primary source from real ESPN header: linescores[0] = 1H, linescores[1] = 2H (ignores ET [2],[3] & PK [4])
    const homeLines = asArr(homeComp["linescores"]);
    const awayLines = asArr(awayComp["linescores"]);
    if (homeLines.length >= 2 && awayLines.length >= 2) {
      const h1 = Number(
        asObj(homeLines[0])?.["displayValue"] ?? asObj(homeLines[0])?.["value"],
      );
      const h2 = Number(
        asObj(homeLines[1])?.["displayValue"] ?? asObj(homeLines[1])?.["value"],
      );
      const a1 = Number(
        asObj(awayLines[0])?.["displayValue"] ?? asObj(awayLines[0])?.["value"],
      );
      const a2 = Number(
        asObj(awayLines[1])?.["displayValue"] ?? asObj(awayLines[1])?.["value"],
      );
      if (
        Number.isInteger(h1) &&
        h1 >= 0 &&
        Number.isInteger(h2) &&
        h2 >= 0 &&
        Number.isInteger(a1) &&
        a1 >= 0 &&
        Number.isInteger(a2) &&
        a2 >= 0
      ) {
        htHome = h1;
        htAway = a1;
        shHome = h2;
        shAway = a2;
        ftHome90 = h1 + h2;
        ftAway90 = a1 + a2;
        htKnown = true;
      }
    }

    // 2) Cross-check / secondary source from keyEvents ONLY if period 1 & 2 markers exist and scores align
    if (!htKnown) {
      const keyEvents = asArr(root?.["keyEvents"])
        .map(asObj)
        .filter((x): x is Record<string, unknown> => x !== null);
      const hasHalfMarker = keyEvents.some((k) => {
        const txt = String(asObj(k["type"])?.["text"] ?? "");
        return (
          txt === "Halftime" ||
          txt === "Start 2nd Half" ||
          txt === "End Regular Time"
        );
      });
      if (hasHalfMarker) {
        let p1H = 0;
        let p1A = 0;
        let p2H = 0;
        let p2A = 0;
        let validEvents = true;
        for (const k of keyEvents) {
          if (k["scoringPlay"] !== true) continue;
          const periodNum = Number(asObj(k["period"])?.["number"] ?? 0);
          if (periodNum !== 1 && periodNum !== 2) continue; // Ignore ET/Penalties (period >= 3)
          const teamId = String(asObj(k["team"])?.["id"] ?? "");
          if (teamId !== homeTeamId && teamId !== awayTeamId) {
            validEvents = false;
            break;
          }
          if (periodNum === 1) {
            if (teamId === homeTeamId) p1H++;
            else p1A++;
          } else {
            if (teamId === homeTeamId) p2H++;
            else p2A++;
          }
        }
        const totalHome = Number(homeComp["score"]);
        const totalAway = Number(awayComp["score"]);
        const statusName = String(
          asObj(asObj(comp?.["status"])?.["type"])?.["name"] ?? "",
        );
        const regularScoreMatchesTotal =
          statusName !== "STATUS_FULL_TIME" ||
          (p1H + p2H === totalHome && p1A + p2A === totalAway);
        if (validEvents && regularScoreMatchesTotal) {
          htHome = p1H;
          htAway = p1A;
          shHome = p2H;
          shAway = p2A;
          ftHome90 = p1H + p2H;
          ftAway90 = p1A + p2A;
          htKnown = true;
        }
      }
    }
  }

  return {
    ...base,
    leagueSlug,
    leagueName,
    statusKind: status.kind,
    statusDetail: status.detail,
    htHome,
    htAway,
    shHome,
    shAway,
    ftHome90,
    ftAway90,
    htKnown,
    summaryFetched: true,
    updatedAtIso: new Date().toISOString(),
  };
}

export async function fetchScoreboardForDate(
  ymd: string,
  ttlMs = 5 * 60 * 1000,
): Promise<HtFtMatchRecord[]> {
  const url = `${ESPN_SCOREBOARD_BASE}?dates=${toEspnDateParam(ymd)}&limit=500`;
  const raw = await fetchJsonWithRetry(url, ttlMs);
  return parseScoreboardResponse(raw);
}

export async function fetchMatchSummary(
  match: HtFtMatchRecord,
): Promise<HtFtMatchRecord> {
  const leagueSegment =
    match.leagueSlug &&
    /^[a-z0-9._-]+$/i.test(match.leagueSlug) &&
    match.leagueSlug.includes(".")
      ? match.leagueSlug
      : "all";
  const ttl =
    match.statusKind === "finished" ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000;
  const url = `${ESPN_SUMMARY_BASE}/${leagueSegment}/summary?event=${match.eventId}`;
  try {
    const raw = await fetchJsonWithRetry(url, ttl);
    return parseSummaryHalftimeAndLeague(raw, match);
  } catch {
    if (leagueSegment !== "all") {
      try {
        const fallbackRaw = await fetchJsonWithRetry(
          `${ESPN_SUMMARY_BASE}/all/summary?event=${match.eventId}`,
          ttl,
        );
        return parseSummaryHalftimeAndLeague(fallbackRaw, match);
      } catch {
        return {
          ...match,
          summaryFetched: true,
          updatedAtIso: new Date().toISOString(),
        };
      }
    }
    return {
      ...match,
      summaryFetched: true,
      updatedAtIso: new Date().toISOString(),
    };
  }
}

export async function fetchTeamScheduleMatches(
  teamId: string,
  leagueSlug?: string,
): Promise<HtFtMatchRecord[]> {
  const segments =
    leagueSlug && /^[a-z0-9._-]+$/i.test(leagueSlug) && leagueSlug.includes(".")
      ? ["all", leagueSlug]
      : ["all"];
  for (const seg of segments) {
    try {
      const url = `${ESPN_SUMMARY_BASE}/${seg}/teams/${encodeURIComponent(teamId)}/schedule`;
      const raw = await fetchJsonWithRetry(url, 30 * 60 * 1000);
      const parsed = parseScoreboardResponse(raw).filter(
        (m) => m.statusKind === "finished" && m.dateZagreb >= "2026-01-01",
      );
      if (parsed.length > 0) return parsed;
    } catch {
      // Try next segment
    }
  }
  return [];
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        const item = items[idx];
        if (item !== undefined) {
          out[idx] = await fn(item);
        }
      }
    },
  );
  await Promise.all(workers);
  return out;
}
