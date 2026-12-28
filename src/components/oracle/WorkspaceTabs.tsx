import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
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
  BookmarkPlus,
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
  ALL_LEAGUES,
  LEAGUES,
  accuracy,
  exportCsv,
  importCsv,
  mergeEntries,
  type Entry,
  type Fixture,
  type Preferences,
} from "@/lib/appData";
import { calculatePrediction } from "@/lib/calculationEngine";
import { testFootballConnection, getMatchOdds } from "@/lib/football.functions";
import { getEspnMatchOdds } from "@/lib/espn.functions";
import { canLoadMatchOdds, completeMatchOdds } from "@/lib/automaticOdds";
import { addDays, type FootballProblem } from "@/lib/footballData";
import { useMatches } from "@/lib/useMatches";
import { useEspnMatches } from "@/lib/useEspnMatches";
import { useActualResults } from "@/lib/useActualResults";
import { downloadBlob } from "@/lib/downloads";
import { CalibrationPanel } from "@/components/oracle/CalibrationPanel";
import { AiChatPanel } from "@/components/oracle/AiChatPanel";
import { BookmakerTable } from "@/components/oracle/BookmakerTable";
import { AiSettingsSection } from "@/components/oracle/AiSettingsSection";
import { useAiSettings, type ActiveCalculation } from "@/lib/aiAssistant";
const percent = (n: number) => `${Math.round(n * 100)}%`;
/** Calendar day where the visitor is, not in UTC. */
function today(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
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
  onTab: (tab: string) => void;
  activeCalc?: ActiveCalculation | null | undefined;
};
export function WorkspaceTabs(p: Props) {
  const t = (en: string, hr: string) => (p.prefs.lang === "hr" ? hr : en);
  const [league, setLeague] = useState(p.prefs.league);
  const [date, setDate] = useState(today);
  const [week, setWeek] = useState(false);
  const [status, setStatus] = useState("");
  const [keyWorks, setKeyWorks] = useState(false);
  const [usage, setUsage] = useState<{ used: number; limit: number } | null>(null);
  const [filter, setFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [compare, setCompare] = useState<string[]>([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const testCall = useServerFn(testFootballConnection);
  const espnOddsCall = useServerFn(getEspnMatchOdds);
  const footballOddsCall = useServerFn(getMatchOdds);
  const selectedOdds = useMutation({
    mutationFn: async (f: Fixture) => {
      let next = f;
      try {
        if (f.id.startsWith("espn-") && f.leagueId) {
          const r = await espnOddsCall({ data: { leagueId: f.leagueId, eventId: f.id.slice(5) } });
          if (r.odds && (!r.estimated || !f.odds)) next = { ...f,
            odds: { ...(!f.estimated && !r.estimated ? f.odds : {}), ...r.odds },
            oddsSource: r.oddsSource, estimated: r.estimated,
            estimatedMarkets: [], estimateBasis: r.estimated ? "season" : undefined };
        } else if (!f.odds && p.apiKey && /^\d+$/.test(f.id)) {
          const r = await footballOddsCall({ data: { apiKey: p.apiKey, fixtureId: Number(f.id) } });
          if (r.odds) next = { ...f, odds: r.odds, estimated: r.estimated, books: r.books,
            estimateBasis: r.estimated ? "season" : undefined };
        }
      } catch {
        // A missing provider response does not erase available prices or block a labelled fallback.
      }
      return completeMatchOdds(next);
    },
    onSuccess: (f) => p.onFixture(f),
    onError: () => toast.error(t("Could not prepare this match. Try again.", "Utakmicu nije moguće pripremiti. Pokušajte ponovno.")),
  });
  const [source, setSource] = useState<"espn" | "api-football">(p.apiKey ? "api-football" : "espn");
  const matchQuery = {
    leagueId: league,
    date,
    days: week && league !== ALL_LEAGUES ? 7 : 1,
  };
  const espnMatches = useEspnMatches(matchQuery, source === "espn" && p.tab === "matches");
  const footballMatches = useMatches(p.apiKey, {
    leagueId: league,
    date,
    days: week && league !== ALL_LEAGUES ? 7 : 1,
  });
  const matches = source === "espn" ? espnMatches : footballMatches;
  const { fixtures, stamp } = matches;
  const results = useActualResults(p.apiKey, p.entries, p.setEntries);
  const ai = useAiSettings();
  const predictions = useMemo(
    () =>
      new Map(
        fixtures.flatMap((f) =>
          f.odds
    ? [[f.id, calculatePrediction(f.odds, { estimated: Boolean(f.estimated), ...(f.league ? { league: f.league } : {}) })] as const]
 : [],
        ),
      ),
    [fixtures],
  );
  const explain = (problem: FootballProblem, allowed = "") =>
    ({
      "": "",
      key: t(
        "API-Football does not accept this key. Copy it again from your API-Football dashboard.",
        "API-Football ne prihvaća ovaj ključ. Kopirajte ga ponovno iz svog API-Football računa.",
      ),
      plan: allowed
        ? t(
            `Your API-Football plan only covers ${allowed}. Pick another day or upgrade the plan.`,
            `Vaš API-Football paket pokriva samo razdoblje ${allowed}. Odaberite drugi dan ili veći paket.`,
          )
        : t(
            "Your API-Football plan does not include this. Try today or tomorrow.",
            "Vaš API-Football paket ovo ne uključuje. Pokušajte s današnjim ili sutrašnjim danom.",
          ),
      daily: t(
        "Today's API-Football requests are used up. They reset at midnight UTC.",
        "Današnji API-Football zahtjevi su potrošeni. Obnavljaju se u ponoć po UTC-u.",
      ),
      rate: t(
        "Too many requests in one minute. Wait a minute, then continue.",
        "Previše zahtjeva u jednoj minuti. Pričekajte minutu pa nastavite.",
      ),
      suspended: t(
        "API-Football has suspended this account. Check it in your API-Football dashboard.",
        "API-Football je obustavio ovaj račun. Provjerite ga na API-Football stranici.",
      ),
      offline: t(
        "API-Football could not be reached. Check your connection and try again.",
        "API-Football trenutačno nije dostupan. Provjerite internet i pokušajte ponovno.",
      ),
    })[problem];
  const test = useMutation({
    mutationFn: testCall,
    onSuccess: (r) => {
      setStatus(
        r.problem ? explain(r.problem, r.allowed) : t("Connection successful", "Veza uspješna"),
      );
      setKeyWorks(!r.problem);
      if (!r.problem) setUsage({ used: r.used, limit: r.limit });
    },
    onError: () => setStatus(t("Connection failed", "Veza nije uspjela")),
  });
  const { load } = matches;
  // Opening the tab with a key is enough: matches load by themselves unless fresh ones are saved.
  useEffect(() => {
    if (p.tab === "matches" && navigator.onLine) void load(false);
  }, [p.tab, load]);
  useEffect(() => {
    if (!p.prefs.autoRefresh || p.tab !== "matches" || !p.apiKey) return;
    const timer = setInterval(() => {
      if (navigator.onLine) void load(true);
    }, 1800000);
    return () => clearInterval(timer);
  }, [p.prefs.autoRefresh, p.tab, p.apiKey, load]);
  const resultsChecked = useRef(false);
  const refreshResults = results.refresh;
  useEffect(() => {
    if (p.tab !== "history" || !p.apiKey || !results.waiting || resultsChecked.current) return;
    if (!navigator.onLine) return;
    resultsChecked.current = true;
    void refreshResults();
  }, [p.tab, p.apiKey, results.waiting, refreshResults]);
  const saveAll = () => {
    const known = new Set(p.entries.map((e) => e.matchId));
    const added = fixtures.flatMap((f): Entry[] => {
      const result = predictions.get(f.id);
      // A prediction saved after kick-off would flatter the accuracy figures.
      if (!f.odds || !result || known.has(f.id) || Date.parse(f.kickoff) <= Date.now()) return [];
      return [
        {
          id: crypto.randomUUID(),
          time: new Date().toISOString(),
          odds: f.odds,
          options: f.estimated ? { estimated: true } : {},
          result,
          favorite: false,
          homeTeam: f.home,
          awayTeam: f.away,
          league: f.league,
          matchId: f.id,
          kickoff: f.kickoff,
        },
      ];
    });
    if (added.length) p.setEntries((list) => [...added, ...list]);
    toast.info(
      added.length
        ? t(
            `${added.length} predictions saved to History.`,
            `Spremljeno prognoza: ${added.length}.`,
          )
        : t(
            "Nothing new to save. Only matches that have not started count.",
            "Nema novih prognoza za spremanje. Broje se samo utakmice koje još nisu počele.",
          ),
    );
  };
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
  const leagueOptions = [
    { value: String(ALL_LEAGUES), label: t("All leagues", "Sve lige") },
    ...LEAGUES.map((l) => ({ value: String(l.id), label: l.name })),
  ];
  if (p.tab === "ai")
    return (
      <AiChatPanel
        settings={ai.settings}
        lang={p.prefs.lang}
        fixtures={fixtures}
        activeCalc={p.activeCalc ?? null}
        onSettings={() => p.onTab("settings")}
      />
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
            {p.sync === "synced" ? "CLOUD" : t("ON THIS DEVICE", "NA OVOM UREĐAJU")}
          </span>
        </div>
        <div className="settings-grid">
          <AiSettingsSection
            settings={ai.settings}
            update={ai.update}
            lang={p.prefs.lang}
            onOpen={() => p.onTab("ai")}
          />
          <section>
            <h3>API-Football</h3>
            <label className="setting-field">
              {t("API key", "API ključ")}
              <input
                type="password"
                autoComplete="off"
                value={p.apiKey}
                onChange={(e) => {
                  p.setApiKey(e.target.value.trim());
                  setStatus("");
                  setKeyWorks(false);
                }}
                placeholder={t("Paste your personal API key", "Unesite osobni API ključ")}
              />
            </label>
            <p className="muted-copy">
              {t(
                "The key is kept until you close this tab and is never saved to history. Free plans load matches day by day; loading a whole week needs a paid plan.",
                "Ključ se čuva dok ne zatvorite karticu i nikada se ne sprema u povijest. Besplatni paket učitava utakmice dan po dan; cijeli tjedan traži plaćeni paket.",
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
            {keyWorks && (
              <button className="primary-button" onClick={() => p.onTab("matches")}>
                {t("Open matches", "Otvori utakmice")}
                <ArrowRight size={15} />
              </button>
            )}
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
              leagueOptions,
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
            {switcher(
              t("Show detailed analysis", "Prikaži detaljnu analizu"),
              p.prefs.details,
              (v) => p.setPrefs((x) => ({ ...x, details: v })),
            )}
            {p.prefs.details && (
              <>
                {pick(
                  t("Alternative scores", "Alternativni rezultati"),
                  String(p.prefs.alternatives),
                  (v) => p.setPrefs((x) => ({ ...x, alternatives: Number(v) })),
                  [3, 5, 10].map((n) => ({ value: String(n), label: String(n) })),
                )}
                {switcher(t("Show heatmap", "Prikaži kartu rezultata"), p.prefs.heatmap, (v) =>
                  p.setPrefs((x) => ({ ...x, heatmap: v })),
                )}
                {switcher(
                  t("Show market comparison", "Prikaži usporedbu tržišta"),
                  p.prefs.comparison,
                  (v) => p.setPrefs((x) => ({ ...x, comparison: v })),
                )}
              </>
            )}
            {switcher(t("Calculation sound", "Zvuk izračuna"), p.prefs.sound, (v) =>
              p.setPrefs((x) => ({ ...x, sound: v })),
            )}
          </section>
          <section className="data-management">
            <h3>{t("Data management", "Upravljanje podacima")}</h3>
            <p className="muted-copy">
              {t(
                "Your history is kept in this browser. Export a backup before clearing browser data or changing device.",
                "Povijest se čuva u ovom pregledniku. Izvezite sigurnosnu kopiju prije brisanja podataka preglednika ili promjene uređaja.",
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
                onClick={() => {
                  if (
                    !confirm(
                      t(
                        "Clear saved matches? History and favorites stay.",
                        "Obrisati spremljene utakmice? Povijest i favoriti ostaju.",
                      ),
                    )
                  )
                    return;
                  matches.clear();
                  toast.info(t("Saved matches cleared.", "Spremljene utakmice obrisane."));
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
        ? t("Just updated", "Upravo osvježeno")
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
              t("Match source", "Izvor utakmica"),
              source,
              (v) => setSource(v === "espn" ? "espn" : "api-football"),
              [
                { value: "espn", label: t("ESPN · no API key", "ESPN · bez API ključa") },
                { value: "api-football", label: "API-Football" },
              ],
            )}
            {pick(t("League", "Liga"), String(league), (v) => setLeague(Number(v)), leagueOptions)}
            <label className="setting-field">
              {t("Day", "Dan")}
              <input
                aria-label={t("Day", "Dan")}
                type="date"
                value={date}
                onChange={(e) => {
                  if (e.target.value) setDate(e.target.value);
                }}
              />
            </label>
            <button
              className="primary-button"
              disabled={(source === "api-football" && !p.apiKey) || matches.phase !== "idle"}
              onClick={() => void load(true)}
            >
              <RefreshCw size={15} />
              {matches.phase === "matches"
                ? t("Loading matches…", "Učitavam utakmice…")
                : matches.phase === "odds"
                  ? t("Predicting…", "Računam prognoze…")
                  : t("Load matches", "Učitaj utakmice")}
            </button>
          </div>
          <div className="button-row">
            {[
              { value: today(), label: t("Today", "Danas") },
              { value: addDays(today(), 1), label: t("Tomorrow", "Sutra") },
            ].map((d) => (
              <button
                key={d.value}
                className="subtle-button"
                aria-pressed={date === d.value}
                onClick={() => setDate(d.value)}
              >
                {date === d.value && <Check size={14} />}
                {d.label}
              </button>
            ))}
            {predictions.size > 0 && (
              <button className="subtle-button" onClick={saveAll}>
                <BookmarkPlus size={15} />
                {t("Save all predictions to History", "Spremi sve prognoze u Povijest")}
              </button>
            )}
          </div>
          {league !== ALL_LEAGUES &&
            switcher(
              t(
                source === "espn"
                  ? "Whole week from that day"
                  : "Whole week from that day (paid plan)",
                source === "espn"
                  ? "Cijeli tjedan od tog dana"
                  : "Cijeli tjedan od tog dana (plaćeni paket)",
              ),
              week,
              setWeek,
            )}
          {source === "api-football" && !p.apiKey && (
            <div className="notice">
              <p>
                {t(
                  "Paste your API-Football key in Settings and matches load here with predicted scores.",
                  "Zalijepite API-Football ključ u Postavke i utakmice će se ovdje učitati s predviđenim rezultatima.",
                )}
              </p>
              <button className="subtle-button" onClick={() => p.onTab("settings")}>
                {t("Enter key", "Unesi ključ")}
                <ArrowRight size={14} />
              </button>
            </div>
          )}
          {matches.problem.problem && (
            <p className="notice" role="alert">
              {source === "espn"
                ? t(
                    "ESPN could not load all requested matches. Try again or choose another league.",
                    "ESPN nije uspio učitati tražene utakmice. Pokušajte ponovno ili odaberite drugu ligu.",
                  )
                : explain(matches.problem.problem, matches.problem.allowed)}
            </p>
          )}
          {source === "espn" && (
            <p className="muted-copy">
              {t(
                "ESPN fixtures · predictions calculated by ScoreOracle. Missing odds use available season statistics; no data means no prediction. Live/final matches show scores, not new predictions.",
                "ESPN utakmice · prognoze računa ScoreOracle. Bez kvota koristi dostupnu sezonsku statistiku; bez podataka nema prognoze. Utakmice uživo i završene prikazuju rezultat, ne novu prognozu.",
              )}
            </p>
          )}
          {source === "espn" && espnMatches.partial && (
            <p className="notice" role="status">
              {t(
                "Some ESPN data is unavailable. Showing successfully loaded matches.",
                "Dio ESPN podataka nije dostupan. Prikazane su uspješno učitane utakmice.",
              )}
            </p>
          )}
          {matches.shortened && (
            <p className="notice">
              {t(
                "Your plan cannot load a whole week, so only the chosen day is shown.",
                "Vaš paket ne može učitati cijeli tjedan, pa je prikazan samo odabrani dan.",
              )}
            </p>
          )}
          {matches.missing > 0 && matches.phase === "idle" && p.apiKey && (
            <button className="subtle-button" onClick={() => void matches.loadMissing()}>
              <RefreshCw size={15} />
              {t("Load remaining predictions", "Učitaj preostale prognoze")} ({matches.missing})
            </button>
          )}
          {matches.quota.dayLeft !== null && (
            <p className="quota">
              {t("API-Football requests left today", "Preostalo API-Football zahtjeva danas")}:{" "}
              {matches.quota.dayLeft}
            </p>
          )}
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
              <h3>
                {stamp && !favoritesOnly
                  ? t("No matches on this day.", "Tog dana nema utakmica.")
                  : t("Your next match starts here.", "Vaša sljedeća utakmica počinje ovdje.")}
              </h3>
              <p>
                {t(
                  "Choose another day or league, then load matches.",
                  "Odaberite drugi dan ili ligu pa učitajte utakmice.",
                )}
              </p>
            </div>
          ) : (
            visible.map((f) => {
              const prediction = predictions.get(f.id);
              return (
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
                      {new Date(f.kickoff).toLocaleString(
                        p.prefs.lang === "hr" ? "hr-HR" : "en-GB",
                      )}
                    </p>
                    {prediction && f.odds ? (
                      <>
                        <p className="fixture-prediction">
                          <span>{t("Predicted score", "Predviđeni rezultat")}</span>
                          <b>
                            {prediction.predictedScore.home}–{prediction.predictedScore.away}
                          </b>
                          {f.actual && (
                            <span>
                              {t("Final", "Stvarno")}: {f.actual.replace("-", "–")}
                            </span>
                          )}
                        </p>
                        <p>
                          1 {percent(prediction.homeWin)} · X {percent(prediction.draw)} · 2{" "}
                          {percent(prediction.awayWin)} · {t("Over", "Više")} 2.5{" "}
                          {percent(prediction.over25)}
                        </p>
                        <p>
                          {f.estimated
                            ? t(
                                "No bookmaker odds — estimated from team results",
                                "Nema kvota kladionica — procjena iz rezultata timova",
                              )
                            : [
                                f.oddsSource === "bet365"
                                  ? "Bet365"
                                  : f.oddsSource === "median"
                                    ? t("Bookmaker median", "Prosjek kladionica")
                                    : source === "espn"
                                      ? "ESPN"
                                      : t("Odds", "Kvote"),
                                `1X2 ${f.odds.home.toFixed(2)} / ${f.odds.draw.toFixed(2)} / ${f.odds.away.toFixed(2)}`,
                                f.odds.bttsYes && f.odds.bttsNo
                                  ? `BTTS ${f.odds.bttsYes.toFixed(2)} / ${f.odds.bttsNo.toFixed(2)}`
                                  : null,
                                f.odds.over15 && f.odds.under15
                                  ? `O/U 1.5 ${f.odds.over15.toFixed(2)} / ${f.odds.under15.toFixed(2)}`
                                  : null,
                                f.odds.over25 && f.odds.under25
                                  ? `O/U 2.5 ${f.odds.over25.toFixed(2)} / ${f.odds.under25.toFixed(2)}`
                                  : null,
                                f.odds.over35 && f.odds.under35
                                  ? `O/U 3.5 ${f.odds.over35.toFixed(2)} / ${f.odds.under35.toFixed(2)}`
                                  : null,
                                f.odds.homeScores
                                  ? `${t("Home scores", "Domaćin gol")} ${f.odds.homeScores.toFixed(2)}`
                                  : null,
                                f.odds.awayScores
                                  ? `${t("Away scores", "Gost gol")} ${f.odds.awayScores.toFixed(2)}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                        </p>
                        {f.books && f.books.length > 0 && !f.estimated && (
                          <BookmakerTable
                            books={f.books}
                            base={f.odds}
                            lang={p.prefs.lang}
                            onUse={(odds) => p.onFixture(completeMatchOdds({ ...f, odds, estimated: false, estimatedMarkets: [] }))}
                          />
                        )}
                      </>
                    ) : (
                      <p>
                        {f.actual && `${t("Final", "Stvarno")}: ${f.actual.replace("-", "–")} · `}
                        {matches.phase === "odds" && !f.checked && !f.actual
                          ? t("Prediction is loading…", "Prognoza se učitava…")
                          : t(
                              canLoadMatchOdds(f) ? "Odds will be checked on selection; missing markets will be labelled estimates." : "Pre-match odds are unavailable for this match status.",
                              canLoadMatchOdds(f) ? "Kvote će se provjeriti pri odabiru; nedostajuća tržišta bit će označena kao procjena." : "Za ovaj status utakmice nema kvota prije početka.",
                            )}
                      </p>
                    )}
                  </div>
                  <div className="fixture-actions">
                    <button className="subtle-button" disabled={selectedOdds.isPending || !canLoadMatchOdds(f)}
                      onClick={() => selectedOdds.mutate(f)}>
                      {selectedOdds.isPending && selectedOdds.variables?.id === f.id
                        ? t("Checking odds…", "Provjeravam kvote…") : t("Use in calculator", "U kalkulator")}
                      <ArrowRight size={15} />
                    </button>
                  </div>
                </article>
              );
            })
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
              "Real results arrive on their own for matches picked from the match browser.",
              "Stvarni rezultati stižu sami za utakmice odabrane iz pregleda utakmica.",
            )}
          </p>
        </div>
        <span className="analysis-badge">
          {p.sync === "synced"
            ? t("CLOUD SYNCED", "SPREMLJENO U OBLAK")
            : t("ON THIS DEVICE", "NA OVOM UREĐAJU")}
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
            <small>{t("Correct outcome (1X2)", "Pogođen ishod (1X2)")}</small>
            <strong>
              {statsSummary.outcomes} / {statsSummary.count}
            </strong>
          </div>
        </div>
        <CalibrationPanel entries={p.entries} lang={p.prefs.lang} />
        {results.waiting > 0 && (
          <div className="notice">
            <p>
              {t("Matches waiting for a real result", "Utakmice koje čekaju stvarni rezultat")}:{" "}
              {results.waiting}
              {!p.apiKey &&
                ` · ${t("add your API-Football key in Settings", "dodajte API-Football ključ u Postavkama")}`}
            </p>
            <button
              className="subtle-button"
              disabled={!p.apiKey || results.busy}
              onClick={() => void refreshResults()}
            >
              <RefreshCw size={15} />
              {results.busy
                ? t("Fetching results…", "Dohvaćam rezultate…")
                : t("Fetch real results", "Dohvati stvarne rezultate")}
            </button>
          </div>
        )}
        {results.report && (
          <p className="notice" role="status">
            {t("Results filled in", "Upisano rezultata")}: {results.report.found}
            {results.report.problem && ` · ${explain(results.report.problem)}`}
          </p>
        )}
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
                  key={e.actual ?? ""}
                  entry={e}
                  hr={p.prefs.lang === "hr"}
                  save={(value) =>
                    p.setEntries((x) =>
                      x.map((row) => (row.id === e.id ? { ...row, actual: value } : row)),
                    )
                  }
                />
                <button className="subtle-button" onClick={() => p.onEntry(e)}>
                  {p.prefs.details ? t("Full analysis", "Puna analiza") : t("Open", "Otvori")}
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

        

   
