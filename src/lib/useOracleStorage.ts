import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import {
  DEFAULT_PREFERENCES,
  hydrateEntry,
  mergeEntries,
  type Entry,
  type Preferences,
} from "./appData";
const CLOUD_URL = import.meta.env["VITE_SUPABASE_URL"] as string | undefined;
/** Cloud copies are optional: without anonymous accounts history simply stays on the device. */
async function anonymousAccountsAllowed(): Promise<boolean> {
  const response = await fetch(`${CLOUD_URL}/auth/v1/settings`, {
    headers: { apikey: String(import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ?? "") },
  });
  const settings = (await response.json()) as { external?: { anonymous_users?: boolean } };
  return settings.external?.anonymous_users === true;
}
export function useOracleStorage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [sync, setSync] = useState("local");
  const [cloudReady, setCloudReady] = useState(false);
  const deleted = useRef<string[]>([]);
  const user = useRef<string | null>(null);
  const active = useRef(false);
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("scoreoracle-history-v2") ?? "[]") as unknown[];
      // One damaged record must not take the rest of the history with it.
      setEntries(
        raw.flatMap((value) => {
          try {
            return [hydrateEntry(value)];
          } catch {
            return [];
          }
        }),
      );
      const spoken = /^(hr|bs|sr)/i.test(navigator.language) ? { lang: "hr" as const } : {};
      const stored = JSON.parse(
        localStorage.getItem("scoreoracle-preferences") ?? "{}",
      ) as Partial<Preferences>;
      setPrefs({ ...DEFAULT_PREFERENCES, ...spoken, ...stored });
      setFavorites(JSON.parse(localStorage.getItem("scoreoracle-favorites") ?? "[]") as string[]);
      deleted.current = JSON.parse(localStorage.getItem("scoreoracle-deleted") ?? "[]") as string[];
    } catch {
      toast.error("Saved data could not be read. Export a backup before clearing storage.");
    }
    setReady(true);
    async function connect() {
      if (active.current || !navigator.onLine || !CLOUD_URL) return;
      active.current = true;
      try {
        let session = (await supabase.auth.getSession()).data.session;
        if (!session) {
          if (!(await anonymousAccountsAllowed())) return;
          const auth = await supabase.auth.signInAnonymously();
          if (auth.error) throw auth.error;
          session = auth.data.session;
        }
        if (!session) throw new Error("No session");
        user.current = session.user.id;
        const rows: unknown[] = [];
        let offset = 0;
        for (;;) {
          const r = await supabase
            .from("predictions")
            .select("id,input_odds,actual_result")
            .order("created_at", { ascending: false })
            .order("id")
            .range(offset, offset + 199);
          if (r.error) throw r.error;
          if (!r.data.length) break;
          rows.push(...r.data);
          offset += r.data.length;
        }
        const restored = rows.flatMap((row) => {
          try {
            const r = row as { id: string; input_odds: unknown; actual_result: string | null };
            if (deleted.current.includes(r.id)) return [];
            return [
              {
                ...hydrateEntry(r.input_odds),
                ...(r.actual_result ? { actual: r.actual_result } : {}),
              },
            ];
          } catch {
            return [];
          }
        });
        setEntries((local) => mergeEntries(restored, local));
        setCloudReady(true);
        setSync("synced");
      } catch {
        setSync("local");
      } finally {
        active.current = false;
      }
    }
    void connect();
    window.addEventListener("online", connect);
    return () => window.removeEventListener("online", connect);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem("scoreoracle-history-v2", JSON.stringify(entries));
      localStorage.setItem("scoreoracle-preferences", JSON.stringify(prefs));
      localStorage.setItem("scoreoracle-favorites", JSON.stringify(favorites));
      localStorage.setItem("scoreoracle-deleted", JSON.stringify(deleted.current));
    } catch {
      toast.error(
        prefs.lang === "hr"
          ? "Spremište je puno. Izvezite CSV sigurnosnu kopiju."
          : "Storage full. Export a CSV backup.",
      );
    }
    if (!cloudReady || !user.current) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        setSync("syncing");
        const owner = user.current!;
        for (const id of [...deleted.current]) {
          const r = await supabase.from("predictions").delete().eq("id", id).eq("user_id", owner);
          if (r.error) throw r.error;
          deleted.current = deleted.current.filter((x) => x !== id);
        }
        for (let start = 0; start < entries.length; start += 50) {
          const rows = entries.slice(start, start + 50).map((e) => ({
            id: e.id,
            user_id: owner,
            home_team: e.homeTeam ?? "Home",
            away_team: e.awayTeam ?? "Away",
            league: e.league ?? "",
            predicted_score: `${e.result.predictedScore.home}-${e.result.predictedScore.away}`,
            confidence: e.result.confidence,
            input_odds: { ...e, result: undefined } as unknown as NonNullable<Json>,
            full_analysis: e.result as unknown as NonNullable<Json>,
            actual_result: e.actual ?? null,
            match_id: e.matchId ?? null,
            created_at: e.time,
          }));
          const r = await supabase.from("predictions").upsert(rows);
          if (r.error) throw r.error;
        }
        const r = await supabase.from("user_preferences").upsert({
          user_id: owner,
          settings: prefs as unknown as NonNullable<Json>,
          favorites,
          updated_at: new Date().toISOString(),
        });
        if (r.error) throw r.error;
        localStorage.setItem("scoreoracle-deleted", JSON.stringify(deleted.current));
        if (!cancelled) setSync("synced");
      } catch {
        if (!cancelled) setSync("pending");
      }
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [entries, prefs, favorites, ready, cloudReady]);
  const remove = useCallback((id: string) => {
    deleted.current.push(id);
    setEntries((p) => p.filter((e) => e.id !== id));
  }, []);
  return { entries, setEntries, prefs, setPrefs, favorites, setFavorites, ready, sync, remove };
}
