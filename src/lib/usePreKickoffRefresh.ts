import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getMatchOdds } from "./football.functions";
import type { Entry } from "./appData";
import { applyFreshOdds, dueForRefresh, type RefreshOutcome } from "./preKickoff";

const CHECK_EVERY_MS = 5 * 60 * 1000;
const REQUEST_GAP_MS = 1200;
/** Keeps one check under the API-Football free plan's 10 requests per minute. */
const MAX_PER_CHECK = 8;

/**
 * While the app is open, reloads the odds of saved predictions one to two hours before kick-off
 * and recalculates them. Uses the visitor's own API-Football key; without a key it does nothing.
 */
export function usePreKickoffRefresh(
  apiKey: string,
  entries: Entry[],
  setEntries: Dispatch<SetStateAction<Entry[]>>,
  lang: "en" | "hr",
) {
  const call = useServerFn(getMatchOdds);
  const busy = useRef(false);
  const latest = useRef(entries);
  latest.current = entries;

  const check = useCallback(async () => {
    if (!apiKey || busy.current || !navigator.onLine) return;
    const now = Date.now();
    const due = latest.current.filter((e) => dueForRefresh(e, now)).slice(0, MAX_PER_CHECK);
    if (!due.length) return;
    busy.current = true;
    const changed: RefreshOutcome[] = [];
    try {
      for (let i = 0; i < due.length; i++) {
        const e = due[i];
        if (!e) continue;
        if (i > 0) await new Promise((r) => setTimeout(r, REQUEST_GAP_MS));
        const r = await call({ data: { apiKey, fixtureId: Number(e.matchId) } });
        // Rate, daily or key problems: try again at the next check without marking anything.
        if (r.problem && r.problem !== "plan") break;
        const outcome = applyFreshOdds(e, r.odds, r.estimated, Date.now());
        setEntries((list) => list.map((x) => (x.id === e.id ? outcome.entry : x)));
        if (outcome.scoreChanged) changed.push(outcome);
      }
    } catch {
      // Offline or server unreachable: the next check retries.
    } finally {
      busy.current = false;
    }
    for (const c of changed) {
      const name = `${c.entry.homeTeam ?? "Home"} – ${c.entry.awayTeam ?? "Away"}`;
      toast.info(
        lang === "hr"
          ? `Nove kvote prije početka: ${name} ${c.before} → ${c.after}`
          : `Fresh odds before kick-off: ${name} ${c.before} → ${c.after}`,
      );
    }
  }, [apiKey, call, setEntries, lang]);

  useEffect(() => {
    void check();
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    const wake = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [check]);
}
