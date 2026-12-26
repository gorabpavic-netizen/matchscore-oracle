import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import {
  Star,
  ArrowRight,
  Download,
  Upload,
  RefreshCw,
  Trash2,
  Search,
  Settings2,
  History,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  LEAGUES,
  accuracy,
  exportCsv,
  importCsv,
  mergeEntries,
  type Entry,
  type Fixture,
  type Preferences,
} from "@/lib/appData";
import { getOdds, getTeamStats, testFootballConnection } from "@/lib/football.functions";
import { downloadBlob } from "@/lib/downloads";
type Props = {
  tab: string;
  entries: Entry[];
  setEntries: Dispatch<SetStateAction<Entry[]>>;
  prefs: Preferences;
  setPrefs: Dispatch<SetStateAction<Preferences>>;
  favorites: string[];
  setFavorites: Dispatch<SetStateAction<string[]>>;
  apiKey: string;
  setApiKey: (v: string) => void;
  sync: string;
  remove: (id: string) => void;
  onFixture: (f: Fixture) => void;
  onEntry: (e: Entry) => void;
};
export function WorkspaceTabs(p: Props) {
  const t = (en: string, hr: string) => (p.prefs.lang === "hr" ? hr : en);
  const [league, setLeague] = useState(p.prefs.league);
  const [season, setSeason] = useState(new Date().getUTCFullYear());
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [stamp, setStamp] = useState<string | null>(null);
  const [warning, setWarning] = useState("");
  const [status, setStatus] = useState("");
  const [usage, setUsage] = useState<{ used: number; limit: number } | null>(null);
  const [filter, setFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [compare, setCompare] = useState<string[]>([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const oddsCall = useServerFn(getOdds),
    statsCall = useServerFn(getTeamStats),
    testCall = useServerFn(testFootballConnection);
  const load = useMutation({
    mutationFn: oddsCall,
    onSuccess: (r) => {
      setFixtures(r.fixtures);
      setStamp(r.updatedAt);
      setWarning(r.warning);
      try {
        localStorage.setItem(
          `scoreoracle-fixtures-${league}-${season}`,
          JSON.stringify({ fixtures: r.fixtures, stamp: r.updatedAt }),
        );
      } catch {
        toast.error(t("Match cache could not be saved.", "Utakmice nisu spremljene."));
      }
    },
    onError: () =>
      setWarning(
        t(
          "Connection unavailable. Check your API key and connection.",
          "Veza nije dostupna. Provjerite API ključ i internet.",
        ),
      ),
  });
  const test = useMutation({
    mutationFn: testCall,
    onSuccess: (r) => {
      setStatus(
        r.ok
          ? t("Connection successful", "Veza uspješna")
          : t(
              "Connection failed — check key and plan.",
              "Veza nije uspjela — provjerite ključ i paket.",
            ),
      );
      if (r.ok) setUsage({ used: r.used, limit: r.limit });
    },
    onError: () => setStatus(t("Connection failed", "Veza nije uspjela")),
  });
  const stats = useMutation({
    mutationFn: statsCall,
    onSuccess: (r) => toast.info(JSON.stringify(r.stats) + " · " + r.warning),
    onError: () => toast.error(t("Team stats unavailable", "Statistika nije dostupna")),
  });
  useEffect(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem(`scoreoracle-fixtures-${league}-${season}`) ?? "null",
      ) as { fixtures: Fixture[]; stamp: string } | null;
      setFixtures(saved?.fixtures ?? []);
      setStamp(saved?.stamp ?? null);
    } catch {
      setFixtures([]);
      setStamp(null);
    }
  }, [league, season]);
  useEffect(() => {
    if (!p.prefs.autoRefresh || p.tab !== "matches" || !p.apiKey) return;
    const timer = setInterval(() => {
      if (navigator.onLine) load.mutate({ data: { apiKey: p.apiKey, leagueId: league, season } });
    }, 1800000);
    return () => clearInterval(timer);
  }, [p.prefs.autoRefresh, p.tab, p.apiKey, league, season]);
  const pick = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    options: { value: string; label: string }[],
  ) => (
    <label className="setting-field">
      {label}
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
  const switcher = (label: string, checked: boolean, change: (v: boolean) => void) => (
    <label className="setting-switch">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  );
  if (p.tab === "settings")
    return (
      <section className="panel tab-panel">
        <div className="panel-heading">
          <div>
            <h2>
              <Settings2 size={20} />
              {t("Settings", "Postavke")}
            </h2>
            <p>{t("Your workspace. Your preferences.", "Vaš prostor. Vaše postavke.")}</p>
          </div>
          <span className="analysis-badge">
            {p.sync === "synced" ? "CLOUD" : t("LOCAL / PENDING", "LOKALNO / ČEKA")}
          </span>
        </div>
        <div className="settings-grid">
          <section>
            <h3>API-Football</h3>
            <label className="setting-field">
              {t("API key", "API ključ")}
              <input
                type="password"
                autoComplete="off"
                value={p.apiKey}
                onChange={(e) => p.setApiKey(e.target.value)}
                placeholder={t("Paste your personal API key", "Unesite osobni API ključ")}
              />
            </label>
            <p className="muted-copy">
              {t(
                "Key stays in memory for this session, never in saved history. Requests go securely through the server to API-Football. Free plans may not include current seasons.",
                "Ključ ostaje samo u memoriji ove sesije, nikada u povijesti. Zahtjevi sigurno idu preko poslužitelja u API-Football. Besplatni paketi možda ne podržavaju aktualne sezone.",
              )}
            </p>
            <button
              className="subtle-button"
              disabled={!p.apiKey || test.isPending}
              onClick={() => test.mutate({ data: { apiKey: p.apiKey } })}
            >
              <Check size={15} />
              {t("Test connection", "Testiraj vezu")}
            </button>
            {status && <p role="status">{status}</p>}
            <p className="quota">
              ⚡ {usage ? `${usage.used}/${usage.limit}` : "— / —"}{" "}
              {t("requests used today", "zahtjeva danas")}
            </p>
            {switcher(
              t("Refresh every 30 minutes", "Osvježi svakih 30 minuta"),
              p.prefs.autoRefresh,
              (v) => p.setPrefs((x) => ({ ...x, autoRefresh: v })),
            )}
          </section>
          <section>
            <h3>{t("Prediction preferences", "Postavke prognoza")}</h3>
            {pick(
              t("Default league", "Zadana liga"),
              String(p.prefs.league),
              (v) => p.setPrefs((x) => ({ ...x, league: Number(v) })),
              LEAGUES.map((l) => ({ value: String(l.id), label: l.name })),
            )}
            {pick(
              t("Alternative scores", "Alternativni rezultati"),
              String(p.prefs.alternatives),
              (v) => p.setPrefs((x) => ({ ...x, alternatives: Number(v) })),
              [3, 5, 10].map((n) => ({ value: String(n), label: String(n) })),
            )}
            {pick(
              t("Language", "Jezik"),
              p.prefs.lang,
              (v) => p.setPrefs((x) => ({ ...x, lang: v === "hr" ? "hr" : "en" })),
              [
                { value: "en", label: "English" },
                { value: "hr", label: "Hrvatski" },
              ],
            )}
            {switcher(t("Light mode", "Svijetli način"), p.prefs.light, (v) =>
              p.setPrefs((x) => ({ ...x, light: v })),
            )}
            {switcher(t("Show heatmap", "Prikaži kartu rezultata"), p.prefs.heatmap, (v) =>
              p.setPrefs((x) => ({ ...x, heatmap: v })),
            )}
            {switcher(
              t("Show market comparison", "Prikaži usporedbu tržišta"),
              p.prefs.comparison,
              (v) => p.setPrefs((x) => ({ ...x, comparison: v })),
            )}
            {switcher(t("Calculation sound", "Zvuk izračuna"), p.prefs.sound, (v) =>
              p.setPrefs((x) => ({ ...x, sound: v })),
            )}
          </section>
          <section className="data-management">
            <h3>{t("Data management", "Upravljanje podacima")}</h3>
            <p className="muted-copy">
              {t(
                "Private device account. Export backups before clearing browser data; this account cannot be recovered on another device.",
                "Privatni račun uređaja. Izvezite sigurnosnu kopiju prije brisanja podataka preglednika; račun nije obnovljiv na drugom uređaju.",
              )}
            </p>
            <div className="button-row">
              <button
                className="subtle-button"
                disabled={!p.entries.length}
                onClick={() =>
                  downloadBlob(
                    new Blob([exportCsv(p.entries)], { type: "text/csv;charset=utf-8" }),
                    "scoreoracle-predictions.csv",
                  )
                }
              >
                <Download size={15} />
                {t("Export CSV", "Izvezi CSV")}
              </button>
              <label className="subtle-button file-label">
                <Upload size={15} />
                {t("Import CSV", "Uvezi CSV")}
                <input
                  aria-label={t("Import CSV", "Uvezi CSV")}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const incoming = importCsv(await file.text());
                      p.setEntries((x) => mergeEntries(x, incoming));
                      toast.success(
                        t(
                          `${incoming.length} predictions imported.`,
                          `${incoming.length} prognoza uvezeno.`,
                        ),
                      );
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "CSV error");
                    }
                    e.target.value = "";
                  }}
                />
              </label>
              <button
                className="subtle-button"
                onClick={async () => {
                  if (
                    !confirm(
                      t(
                        "Clear match caches? History and favorites stay.",
                        "Obrisati predmemoriju utakmica? Povijest i favoriti ostaju.",
                      ),
                    )
                  )
                    return;
                  for (const k of Object.keys(localStorage))
                    if (k.startsWith("scoreoracle-fixtures-")) localStorage.removeItem(k);
                  const { supabase } = await import("@/integrations/supabase/client");
                  const a = await supabase.from("odds_cache").delete().neq("cache_key", "");
                  const b = await supabase.from("team_stats_cache").delete().gt("team_id", 0);
                  setFixtures([]);
                  setStamp(null);
                  toast.info(
                    a.error || b.error
                      ? t(
                          "Local caches cleared; cloud cleanup pending.",
                          "Lokalna predmemorija obrisana; oblak čeka.",
                        )
                      : t("Caches cleared.", "Predmemorija obrisana."),
                  );
                }}
              >
                <Trash2 size={15} />
                {t("Clear cached data", "Obriši predmemoriju")}
              </button>
            </div>
            <p className="quota">
              {t("Local storage", "Lokalno spremište")}:{" "}
              {typeof window !== "undefined"
                ? (new Blob([JSON.stringify(p.entries)]).size / 1024).toFixed(1)
                : "0"}{" "}
              KB · {p.entries.length} {t("predictions", "prognoza")}
            </p>
          </section>
        </div>
      </section>
    );
  if (p.tab === "matches") {
    const age = stamp ? (Date.now() - Date.parse(stamp)) / 60000 : Infinity;
    const badge =
      age < 5
        ? t("Live", "Uživo")
        : age < 60
          ? t("Cached", "Spremljeno")
          : t("Offline / stale", "Offline / zastarjelo");
    const visible = fixtures.filter((f) => !favoritesOnly || p.favorites.includes(f.id));
    return (
      <section className="panel tab-panel">
        <div className="panel-heading">
          <div>
            <h2>
              <Search size={20} />
              {t("Match browser", "Pregled utakmica")}
            </h2>
            <p>
              {t(
                "Pick a fixture. Bring the odds into focus.",
                "Odaberite utakmicu i prenesite kvote.",
              )}
            </p>
          </div>
          <span className="analysis-badge">{badge}</span>
        </div>
        <div className="tab-body">
          <div className="fixture-controls">
            {pick(
              t("League", "Liga"),
              String(league),
              (v) => setLeague(Number(v)),
              LEAGUES.map((l) => ({ value: String(l.id), label: l.name })),
            )}
            <label className="setting-field">
              {t("Season starts in", "Početak sezone")}
              <input
                aria-label={t("Season starts in", "Početak sezone")}
                type="number"
                min="2000"
                max="2100"
                value={season}
                onChange={(e) => setSeason(Number(e.target.value))}
              />
            </label>
            <button
              className="primary-button"
              disabled={!p.apiKey || load.isPending || season < 2000 || season > 2100}
              onClick={() => load.mutate({ data: { apiKey: p.apiKey, leagueId: league, season } })}
            >
              <RefreshCw size={15} />
              {load.isPending ? t("Loading…", "Učitavam…") : t("Load matches", "Učitaj utakmice")}
            </button>
          </div>
          {!p.apiKey && (
            <p className="notice">
              {t(
                "Add an API-Football key in Settings to load real fixtures. No invented fixtures are shown.",
                "Dodajte API-Football ključ u Postavkama za stvarne utakmice. Izmišljene utakmice se ne prikazuju.",
              )}
            </p>
          )}
          {warning && <p className="notice">{warning}</p>}
          {age > 240 && stamp && (
            <p className="notice">
              {t(
                "Saved matches are more than 4 hours old. Odds may have changed.",
                "Spremljene utakmice starije su od 4 sata. Kvote su se možda promijenile.",
              )}
            </p>
          )}
          {switcher(
            `⭐ ${t("Favorites only", "Samo favoriti")} (${p.favorites.length})`,
            favoritesOnly,
            setFavoritesOnly,
          )}
          {!visible.length ? (
            <div className="empty-history">
              <Search size={32} />
              <h3>{t("Your next match starts here.", "Vaša sljedeća utakmica počinje ovdje.")}</h3>
              <p>
                {t(
                  "Load a league or open your saved favorites.",
                  "Učitajte ligu ili otvorite spremljene favorite.",
                )}
              </p>
            </div>
          ) : (
            visible.map((f) => (
              <article className="fixture-card" key={f.id}>
                <button
                  className="icon-button"
                  aria-label={`${t("Favorite", "Favorit")} ${f.home} ${f.away}`}
                  onClick={() =>
                    p.setFavorites((x) =>
                      x.includes(f.id) ? x.filter((id) => id !== f.id) : [...x, f.id],
                    )
                  }
                >
                  <Star fill={p.favorites.includes(f.id) ? "currentColor" : "none"} size={20} />
                </button>
                <div>
                  <h3>
                    {f.home} <span>vs</span> {f.away}
                  </h3>
                  <p>
                    {f.league} ·{" "}
                    {new Date(f.kickoff).toLocaleString(p.prefs.lang === "hr" ? "hr-HR" : "en-GB")}
                  </p>
                  <strong>
                    {f.odds
                      ? `${f.odds.home.toFixed(2)} / ${f.odds.draw.toFixed(2)} / ${f.odds.away.toFixed(2)}`
                      : t(
                          "Odds not available — enter manually",
                          "Kvote nisu dostupne — unesite ručno",
                        )}
                  </strong>
                </div>
                <div className="fixture-actions">
                  <button className="subtle-button" onClick={() => p.onFixture(f)}>
                    {t("Use in calculator", "U kalkulator")}
                    <ArrowRight size={15} />
                  </button>
                  {f.homeId && p.apiKey && (
                    <button
                      className="subtle-button"
                      disabled={stats.isPending}
                      onClick={() =>
                        stats.mutate({
                          data: { apiKey: p.apiKey, leagueId: league, season, teamId: f.homeId! },
                        })
                      }
                    >
                      {t("Home team stats", "Statistika domaćina")}
                    </button>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      </section>
    );
  }
  const statsSummary = accuracy(p.entries);
  const filtered = p.entries.filter(
    (e) =>
      (!filter || (e.league ?? "") === filter) &&
      (!from || e.time.slice(0, 10) >= from) &&
      (!to || e.time.slice(0, 10) <= to),
  );
  const selected = p.entries.filter((e) => compare.includes(e.id));
  return (
    <section className="panel tab-panel">
      <div className="panel-heading">
        <div>
          <h2>
            <History size={20} />
            {t("Prediction history", "Povijest prognoza")}
          </h2>
          <p>
            {t(
              "Saved on your device. Synced privately when online.",
              "Spremljeno na uređaj. Privatna sinkronizacija kada ste online.",
            )}
          </p>
        </div>
        <span className="analysis-badge">
          {p.sync === "synced"
            ? t("CLOUD SYNCED", "SPREMLJENO U OBLAK")
            : t("LOCAL / PENDING", "LOKALNO / ČEKA")}
        </span>
      </div>
      <div className="tab-body">
        <div className="accuracy-cards">
          <div>
            <small>{t("Last 10 settled predictions", "Zadnjih 10 završenih prognoza")}</small>
            <strong>
              {statsSummary.correct} / {statsSummary.count}
            </strong>
          </div>
          <div>
            <small>{t("Correct-score accuracy", "Točnost rezultata")}</small>
            <strong>
              {statsSummary.count
                ? Math.round((statsSummary.correct / statsSummary.count) * 100)
                : 0}
              %
            </strong>
          </div>
          <div>
            <small>{t("Current streak", "Aktualni niz")}</small>
            <strong>🔥 {statsSummary.streak}</strong>
          </div>
        </div>
        <div className="history-filters">
          {pick(
            t("League filter", "Filtriraj ligu"),
            filter || "all",
            (v) => setFilter(v === "all" ? "" : v),
            [
              { value: "all", label: t("All leagues", "Sve lige") },
              ...[
                ...new Set(p.entries.map((e) => e.league).filter((x): x is string => Boolean(x))),
              ].map((l) => ({ value: l, label: l })),
            ],
          )}
          <label className="setting-field">
            {t("From", "Od")}
            <input
              aria-label={t("From", "Od")}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="setting-field">
            {t("To", "Do")}
            <input
              aria-label={t("To", "Do")}
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
        <p className="muted-copy">
          {t("Select 2–3 predictions to compare.", "Odaberite 2–3 prognoze za usporedbu.")}
        </p>
        {selected.length >= 2 && (
          <div className="compare-grid">
            {selected.map((e) => (
              <article key={e.id}>
                <h3>
                  {e.homeTeam ?? t("Home", "Domaćin")} / {e.awayTeam ?? t("Away", "Gost")}
                </h3>
                <strong>
                  {e.result.predictedScore.home}–{e.result.predictedScore.away}
                </strong>
                <p>
                  {t("Confidence", "Pouzdanost")}: {e.result.confidence}%
                </p>
                <p>
                  BTTS {(e.result.btts * 100).toFixed(1)}% · O2.5{" "}
                  {(e.result.over25 * 100).toFixed(1)}%
                </p>
              </article>
            ))}
          </div>
        )}
        {!filtered.length ? (
          <div className="empty-history">
            <History size={32} />
            <h3>{t("No predictions yet", "Još nema prognoza")}</h3>
            <p>
              {t(
                "Calculate a match to start your history.",
                "Izračunajte utakmicu za početak povijesti.",
              )}
            </p>
          </div>
        ) : (
          filtered.map((e) => (
            <article
              className="prediction-card"
              key={e.id}
              onTouchStart={(event) => {
                event.currentTarget.dataset["startX"] = String(event.touches[0]?.clientX ?? 0);
              }}
              onTouchEnd={(event) => {
                const start = Number(event.currentTarget.dataset["startX"]);
                const end = event.changedTouches[0]?.clientX ?? start;
                if (
                  start - end > 100 &&
                  confirm(t("Delete this prediction?", "Obrisati prognozu?"))
                )
                  p.remove(e.id);
              }}
            >
              <div className="prediction-header">
                <input
                  type="checkbox"
                  aria-label={`${t("Compare", "Usporedi")} ${e.id}`}
                  checked={compare.includes(e.id)}
                  onChange={() =>
                    setCompare((x) =>
                      x.includes(e.id)
                        ? x.filter((id) => id !== e.id)
                        : x.length < 3
                          ? [...x, e.id]
                          : x,
                    )
                  }
                />
                <div>
                  <h3>
                    {e.homeTeam ?? t("Home", "Domaćin")}{" "}
                    <b>
                      {e.result.predictedScore.home}–{e.result.predictedScore.away}
                    </b>{" "}
                    {e.awayTeam ?? t("Away", "Gost")}
                  </h3>
                  <p>
                    {e.league || t("Manual match", "Ručni unos")} ·{" "}
                    {new Date(e.time).toLocaleString(p.prefs.lang === "hr" ? "hr-HR" : "en-GB")} ·{" "}
                    {e.result.confidence}%
                  </p>
                </div>
                <button
                  className="icon-button"
                  aria-label={t("Delete prediction", "Obriši prognozu")}
                  onClick={() => {
                    if (confirm(t("Delete this prediction?", "Obrisati prognozu?"))) p.remove(e.id);
                  }}
                >
                  <Trash2 size={17} />
                </button>
              </div>
              <div className="actual-row">
                <ActualResult
                  entry={e}
                  hr={p.prefs.lang === "hr"}
                  save={(value) =>
                    p.setEntries((x) =>
                      x.map((row) => (row.id === e.id ? { ...row, actual: value } : row)),
                    )
                  }
                />
                <button className="subtle-button" onClick={() => p.onEntry(e)}>
                  {t("Full analysis", "Puna analiza")}
                  <ArrowRight size={14} />
                </button>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}
function ActualResult({
  entry,
  hr,
  save,
}: {
  entry: Entry;
  hr: boolean;
  save: (v: string) => void;
}) {
  const [value, setValue] = useState(entry.actual ?? "");
  return (
    <form
      className="actual-form"
      onSubmit={(e) => {
        e.preventDefault();
        const match = /^\s*(\d{1,2})\s*[-:]\s*(\d{1,2})\s*$/.exec(value);
        if (!match) {
          toast.error(hr ? "Unesite rezultat poput 2-1." : "Enter a score like 2-1.");
          return;
        }
        save(`${Number(match[1])}-${Number(match[2])}`);
      }}
    >
      <label>
        {hr ? "Stvarni rezultat" : "Actual result"}
        <input
          aria-label={`${hr ? "Stvarni rezultat" : "Actual result"} ${entry.id}`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="2-1"
          maxLength={8}
        />
      </label>
      <button className="subtle-button" type="submit">
        {hr ? "Spremi" : "Save"}
      </button>
      {entry.actual && (
        <span>
          {entry.actual ===
          `${entry.result.predictedScore.home}-${entry.result.predictedScore.away}`
            ? "✅"
            : "✕"}{" "}
          {entry.actual}
        </span>
      )}
    </form>
  );
}
