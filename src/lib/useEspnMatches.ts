import { useCallback, useState, useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getEspnMatches } from "./espn.functions";
import type { MatchQuery } from "./useMatches";
import type { FootballProblem } from "./footballData";
export function useEspnMatches(query: MatchQuery, enabled: boolean) {
  const call = useServerFn(getEspnMatches),
    client = useQueryClient();
  const [timezone, setTimezone] = useState("UTC");
  useEffect(() => {
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  }, []);
  const { leagueId, date, days } = query;
  const key = ["espn-matches", leagueId, date, days, timezone];
  const result = useQuery({
    queryKey: key,
    queryFn: () => call({ data: { leagueId, date, days, timezone } }),
    enabled,
    staleTime: 30 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const refetch = result.refetch;
  const load = useCallback(
    async (force: boolean) => {
      if (force) await refetch();
    },
    [refetch],
  );
  return {
    fixtures: result.data?.fixtures ?? [],
    stamp: result.dataUpdatedAt ? new Date(result.dataUpdatedAt).toISOString() : null,
    problem: {
      problem: (result.isError || (result.data?.failed && !result.data.fixtures.length)
        ? "offline"
        : "") as FootballProblem,
      allowed: "",
    },
    partial: Boolean(result.data?.failed && result.data.fixtures.length),
    shortened: false,
    phase: (result.isFetching ? "matches" : "idle") as "matches" | "odds" | "idle",
    quota: { dayLeft: null, minuteLeft: null },
    missing: 0,
    load,
    loadMissing: async () => {},
    clear: () => client.removeQueries({ queryKey: ["espn-matches"] }),
  };
}
