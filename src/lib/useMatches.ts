import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getLeagueOdds, getMatches, getMatchOdds } from "./football.functions";
import type { FootballProblem, Quota } from "./footballData";
import type { Fixture } from "./appData";

export type MatchQuery = { leagueId: number; date: string; days: number };
const PREFIX = "scoreoracle-fixtures-";
const FRESH_MS = 30 * 60 * 1000;
/** Without league filters every match costs one or two requests, so stop well before the limit. */
const MAX_SINGLE_LOOKUPS = 12;
const keyOf = (q: MatchQuery) => `${PREFIX}v3-${q.leagueId}-${q.date}-${q.days}`;
const isClosed = (f: Fixture) =>
  Boolean(f.actual) || ["PST", "CANC", "ABD"].includes(f.status ?? "");

function readCache(q: MatchQuery): { fixtures: Fixture[]; stamp: string } | null {
  try {
    const value = JSON.parse(localStorage.getItem(keyOf(q)) ?? "null") as {
      fixtures?: Fixture[];
      stamp?: string;
    } | null;
    return Array.isArray(value?.fixtures) && value.stamp
      ? { fixtures: value.fixtures, stamp: value.stamp }
      : null;
  } catch {
    return null;
  }
}
function writeCache(q: MatchQuery, fixtures: Fixture[], stamp: string) {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(PREFIX) || key === keyOf(q)) continue;
      const saved = /"stamp":"([^"]+)"/.exec(localStorage.getItem(key) ?? "")?.[1];
      if (!saved || Date.now() - Date.parse(saved) > 3 * 86400000) localStorage.removeItem(key);
    }
    localStorage.setItem(keyOf(q), JSON.stringify({ fixtures, stamp }));
  } catch {
    // A full device storage only costs the offline copy; the matches stay on screen.
  }
}

/** Loads matches first, then fills in odds step by step so predictions appear as they arrive. */
export function useMatches(apiKey: string, query: MatchQuery) {
  const { leagueId, date, days } = query;
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [stamp, setStamp] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ problem: FootballProblem; allowed: string }>({
    problem: "",
    allowed: "",
  });
  const [shortened, setShortened] = useState(false);
  const [phase, setPhase] = useState<"idle" | "matches" | "odds">("idle");
  const [quota, setQuota] = useState<Quota>({ dayLeft: null, minuteLeft: null });
  const run = useRef(0);
  const matchesCall = useServerFn(getMatches),
    leagueCall = useServerFn(getLeagueOdds),
    singleCall = useServerFn(getMatchOdds);

  useEffect(() => {
    run.current++;
    const saved = readCache({ leagueId, date, days });
    setFixtures(saved?.fixtures ?? []);
    setStamp(saved?.stamp ?? null);
    setProblem({ problem: "", allowed: "" });
    setShortened(false);
    setPhase("idle");
  }, [leagueId, date, days]);
  // Leaving the screen stops the remaining lookups.
  useEffect(
    () => () => {
      run.current++;
    },
    [],
  );

  const fill = useCallback(
    async (id: number, list: Fixture[], at: string, batch: boolean) => {
      const q = { leagueId, date, days };
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      let current = list;
      const active = () => run.current === id;
      const show = (next: Fixture[]) => {
        current = next;
        setFixtures(next);
        writeCache(q, next, at);
      };
      const enough = (left: Quota) =>
        (left.minuteLeft === null || left.minuteLeft >= 2) &&
        (left.dayLeft === null || left.dayLeft >= 2);
      setPhase("odds");
      if (batch) {
        const leagues = new Map<number, number>();
        for (const f of current)
          if (!isClosed(f) && f.leagueId && f.season) leagues.set(f.leagueId, f.season);
        for (const [league, season] of leagues) {
          const r = await leagueCall({
            data: { apiKey, leagueId: league, season, date: days === 1 ? date : null, timezone },
          });
          if (!active()) return;
          setQuota(r.quota);
          show(
            current.map((f) => {
              const odds = r.odds[f.id];
              return odds ? { ...f, odds, estimated: false } : f;
            }),
          );
          if (r.problem === "plan") break;
          if (r.problem && r.problem !== "offline") {
            setProblem({ problem: r.problem, allowed: r.allowed });
            return;
          }
          if (!enough(r.quota)) {
            setProblem({ problem: "rate", allowed: "" });
            return;
          }
        }
      }
      const missing = current.filter((f) => !f.odds && !f.checked && !isClosed(f));
      for (const f of missing.slice(0, MAX_SINGLE_LOOKUPS)) {
        const r = await singleCall({ data: { apiKey, fixtureId: Number(f.id) } });
        if (!active()) return;
        setQuota(r.quota);
        if (r.problem && r.problem !== "plan") {
          setProblem({ problem: r.problem, allowed: r.allowed });
          return;
        }
        show(
          current.map((x) =>
            x.id === f.id
              ? { ...x, odds: r.odds, estimated: r.estimated && Boolean(r.odds), checked: true }
              : x,
          ),
        );
        if (!enough(r.quota) && current.some((x) => !x.odds && !x.checked && !isClosed(x))) {
          setProblem({ problem: "rate", allowed: "" });
          return;
        }
      }
    },
    [apiKey, leagueId, date, days, leagueCall, singleCall],
  );

  const load = useCallback(
    async (force: boolean) => {
      if (!apiKey) return;
      const q = { leagueId, date, days };
      const saved = readCache(q);
      if (!force && saved && Date.now() - Date.parse(saved.stamp) < FRESH_MS) return;
      const id = ++run.current;
      setPhase("matches");
      setProblem({ problem: "", allowed: "" });
      try {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        const r = await matchesCall({ data: { apiKey, ...q, timezone } });
        if (run.current !== id) return;
        setQuota(r.quota);
        setShortened(r.shortened);
        if (r.problem) {
          setProblem({ problem: r.problem, allowed: r.allowed });
          return;
        }
        // Keep earlier prices visible until newer ones replace them.
        const before = new Map((saved?.fixtures ?? []).map((f) => [f.id, f]));
        const next = r.fixtures.map((f) => {
          const old = before.get(f.id);
          return old?.odds ? { ...f, odds: old.odds, estimated: old.estimated } : f;
        });
        const at = new Date().toISOString();
        setFixtures(next);
        setStamp(at);
        writeCache(q, next, at);
        await fill(id, next, at, true);
      } catch {
        if (run.current === id) setProblem({ problem: "offline", allowed: "" });
      } finally {
        if (run.current === id) setPhase("idle");
      }
    },
    [apiKey, leagueId, date, days, matchesCall, fill],
  );
  const loadMissing = useCallback(async () => {
    const id = ++run.current;
    setProblem({ problem: "", allowed: "" });
    try {
      await fill(id, fixtures, stamp ?? new Date().toISOString(), false);
    } catch {
      if (run.current === id) setProblem({ problem: "offline", allowed: "" });
    } finally {
      if (run.current === id) setPhase("idle");
    }
  }, [fill, fixtures, stamp]);
  const missing = fixtures.filter((f) => !f.odds && !f.checked && !isClosed(f)).length;
  const clear = useCallback(() => {
    run.current++;
    for (const key of Object.keys(localStorage))
      if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    setFixtures([]);
    setStamp(null);
    setPhase("idle");
  }, []);
  return { fixtures, stamp, problem, shortened, phase, quota, missing, load, loadMissing, clear };
}
