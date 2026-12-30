import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getActualResults } from "./football.functions";
import { awaitingResult, type Entry } from "./appData";
import type { FootballProblem } from "./footballData";

/** Fills in the real score of every saved prediction whose match should be over by now. */
export function useActualResults(
  apiKey: string,
  entries: Entry[],
  setEntries: Dispatch<SetStateAction<Entry[]>>,
) {
  const call = useServerFn(getActualResults);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{ found: number; problem: FootballProblem } | null>(null);
  const waiting = useMemo(
    () => [
      ...new Set(
        entries.filter((e) => awaitingResult(e, Date.now())).map((e) => Number(e.matchId)),
      ),
    ],
    [entries],
  );
  const refresh = useCallback(async () => {
    if (!apiKey || !waiting.length || busy) return;
    setBusy(true);
    let found = 0;
    let problem: FootballProblem = "";
    try {
      for (let i = 0; i < waiting.length; i += 20) {
        const ids = waiting.slice(i, i + 20);
        const r = await call({ data: { apiKey, ids } });
        const scores = new Map(r.results.map((x) => [x.id, x.score]));
        found += scores.size;
        if (scores.size)
          setEntries((list) =>
            list.map((e) => {
              const score = e.matchId ? scores.get(e.matchId) : undefined;
              return score && !e.actual ? { ...e, actual: score } : e;
            }),
          );
        problem = r.problem || (r.checked < ids.length ? "rate" : "");
        if (problem) break;
      }
    } catch {
      problem = "offline";
    } finally {
      setReport({ found, problem });
      setBusy(false);
    }
  }, [apiKey, waiting, busy, call, setEntries]);
  return { waiting: waiting.length, busy, report, refresh };
}
