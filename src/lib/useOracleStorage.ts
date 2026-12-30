import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_PREFERENCES,
  hydrateEntry,
  type Entry,
  type Preferences,
} from "./appData";

export function useOracleStorage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("scoreoracle-history-v2") ?? "[]") as unknown[];
      setEntries(
        Array.isArray(raw)
          ? raw.flatMap((value) => {
              try {
                return [hydrateEntry(value)];
              } catch {
                return [];
              }
            })
          : [],
      );
      const spoken = /^(hr|bs|sr)/i.test(navigator.language) ? { lang: "hr" as const } : {};
      const stored = JSON.parse(localStorage.getItem("scoreoracle-preferences") ?? "{}") as Partial<Preferences>;
      setPrefs({ ...DEFAULT_PREFERENCES, ...spoken, ...stored });
      const favs = JSON.parse(localStorage.getItem("scoreoracle-favorites") ?? "[]") as unknown;
      setFavorites(Array.isArray(favs) ? favs.filter((x): x is string => typeof x === "string") : []);
    } catch {
      // Ignore corrupt localStorage entries and use defaults.
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem("scoreoracle-history-v2", JSON.stringify(entries));
    } catch {
      // Storage unavailable or full.
    }
  }, [entries, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem("scoreoracle-preferences", JSON.stringify(prefs));
    } catch {
      // Storage unavailable or full.
    }
  }, [prefs, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem("scoreoracle-favorites", JSON.stringify(favorites));
    } catch {
      // Storage unavailable or full.
    }
  }, [favorites, ready]);

  const remove = useCallback((id: string) => {
    setEntries((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return {
    entries,
    setEntries,
    prefs,
    setPrefs,
    favorites,
    setFavorites,
    ready,
    sync: "local",
    remove,
  };
}
