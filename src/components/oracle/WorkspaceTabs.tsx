import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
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
  BookmarkCheck,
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
  importCsvBundle,
  mergeEntries,
  type Entry,
  type ExportedKeysConfig,
  type Fixture,
  type Preferences,
} from "@/lib/appData";
import { calculatePrediction, fixtureModelOptions } from "@/lib/calculationEngine";
import { buildSuggestedTicket, topTicketPicks } from "@/lib/ticketPicks";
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
import { CouncilTab } from "@/components/oracle/CouncilTab";
import { runCouncil } from "@/lib/council.functions";
import { GoalPulseTab } from "@/components/oracle/GoalPulseTab";
import { getGoalPulseDetail, getGoalPulseLive } from "@/lib/goalpulse.functions";
import { MarketDeskTab } from "@/components/oracle/MarketDeskTab";
import { HalfTimeIqTab } from "@/components/oracle/HalfTimeIqTab";
import { OddPulseTab } from "@/components/oracle/OddPulseTab";
import { ExactScoreTab } from "@/components/oracle/ExactScoreTab";
import { GoalMatrixTab } from "@/components/oracle/GoalMatrixTab";
import { GgPredictTab } from "@/components/oracle/GgPredictTab";
import { HtFtPrediktTab } from "@/features/htft/HtFtPrediktTab";
import { TicketBuilderTab } from "@/features/ticketBuilder/TicketBuilderTab";
import { CourtHandballTab } from "@/features/courtHandball/CourtHandballTab";
import { MathPredTab } from "@/features/mathPred/MathPredTab";
import { XgCoreTab } from "@/features/xgCore/XgCoreTab";
import { HoopsTotalsTab } from "@/features/hoopsTotals/HoopsTotalsTab";
import { CornersTab } from "@/features/corners/CornersTab";
import { TotalixTab } from "@/features/totalix/TotalixTab";
import { useAiSettings, writeAiSettings, type ActiveCalculation } from "@/lib/aiAssistant";
const percent = (n: number) => `${Math.round(n * 100)}%`;
function FormRow({
  label,
  form,
  record,
}: {
  label: string;
  form: string;
  record?: string | undefined;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
      <span className="font-medium text-foreground/90">{label}</span>
      <span className="form-pills" aria-label={form}>
        {form
          .slice(0, 5)
          .split("")
          .map((ch, i) => (
            <span key={i} className={`form-pill ${ch.toLowerCase()}`}>
              {ch}
            </span>
          ))}
      </span>
      {record ? <span className="hidden sm:inline opacity-80">{record}</span> : null}
    </span>
  );
}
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
  setApiKey: (v: string, persist?: boolean) => void;
  sync: string;
  remove: (id: string) => void;
  onFixture: (f: Fixture) => void;
  onEntry: (e: Entry) => void;
  onTab: (tab: string) => void;
  activeCalc?: ActiveCalculation | null;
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
  const testCall = testFootballConnection;
  const espnOddsCall = getEspnMatchOdds;
  const footballOddsCall = getMatchOdds;
  const councilCall = runCouncil;
  const [rangeDays, setRangeDays] = useState<1 | 3 | 7>(1);
  const [matchSearch, setMatchSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "real" | "upcoming">("all");
  const [sortBy, setSortBy] = useState<"kickoff" | "pick" | "confidence" | "goals">("kickoff");
  const [source, setSource] = useState<"espn" | "api-football">("espn");
  const [persistApiKey, setPersistApiKey] = useState<boolean>(() => {
    try {
      return typeof localStorage !== "undefined"
        ? localStorage.getItem("scoreoracle-api-key-remember") !== "0"
        : true;
    } catch {
      return true;
    }
  });
  const [includeKeysInCsv, setIncludeKeysInCsv] = useState(true);
  const selectedOdds = useMutation({
    mutationFn: async (f: Fixture) => {
      let next = f;
      try {
        if (f.id.startsWith("espn-") && f.leagueId) {
          const r = await espnOddsCall({ data: { leagueId: f.leagueId, eventId: f.id.slice(5) } });
          const ctx = r.context;
          if (ctx) {
            next = {
              ...next,
              ...(ctx.homeForm ? { homeForm: ctx.homeForm } : {}),
              ...(ctx.awayForm ? { awayForm: ctx.awayForm } : {}),
              ...(ctx.homeRecord ? { homeRecord: ctx.homeRecord } : {}),
              ...(ctx.awayRecord ? { awayRecord: ctx.awayRecord } : {}),
              ...(ctx.h2h ? { h2h: ctx.h2h } : {}),
              ...(ctx.homeAvgFor !== undefined ? { homeAvgFor: ctx.homeAvgFor } : {}),
              ...(ctx.homeAvgAgainst !== undefined ? { homeAvgAgainst: ctx.homeAvgAgainst } : {}),
              ...(ctx.awayAvgFor !== undefined ? { awayAvgFor: ctx.awayAvgFor } : {}),
              ...(ctx.awayAvgAgainst !== undefined ? { awayAvgAgainst: ctx.awayAvgAgainst } : {}),
              ...(ctx.homeRecentGames !== undefined
                ? { homeRecentGames: ctx.homeRecentGames }
                : {}),
              ...(ctx.awayRecentGames !== undefined
                ? { awayRecentGames: ctx.awayRecentGames }
                : {}),
            };
          }
          if (r.odds && (!r.estimated || !f.odds))
            next = {
              ...next,
              odds: { ...(!f.estimated && !r.estimated ? f.odds : {}), ...r.odds },
              oddsSource: r.oddsSource,
              estimated: r.estimated,
              estimatedMarkets: [],
              estimateBasis: r.estimated ? "season" : undefined,
            };
        } else if (!f.odds && p.apiKey && /^\d+$/.test(f.id)) {
          const r = await footballOddsCall({ data: { apiKey: p.apiKey, fixtureId: Number(f.id) } });
          if (r.odds)
            next = {
              ...next,
              odds: r.odds,
              estimated: r.estimated,
              books: r.books,
              estimateBasis: r.estimated ? "season" : undefined,
            };
        }
      } catch {
        // A missing provider response does not erase available prices or block a labelled fallback.
      }
      return completeMatchOdds(next);
    },
    onSuccess: (f) => p.onFixture(f),
    onError: () =>
      toast.error(
        t(
          "Could not prepare this match. Try again.",
          "Utakmicu nije moguće pripremiti. Pokušajte ponovno.",
        ),
      ),
  });
  const activeDays = week && league !== ALL_LEAGUES ? 7 : rangeDays;
  const matchQuery = {
    leagueId: league,
    date,
    days: activeDays,
  };
  const [exactScoreDate, setExactScoreDate] = useState(today);
  const exactScoreQuery = useMemo(
    () => ({ leagueId: ALL_LEAGUES, date: exactScoreDate, days: 7 as const }),
    [exactScoreDate],
  );
  const espnMatches = useEspnMatches(
    matchQuery,
    source === "espn" &&
      (p.tab === "matches" ||
        p.tab === "council" ||
        p.tab === "goalpulse" ||
        p.tab === "marketdesk" ||
        p.tab === "halftimeiq" ||
        p.tab === "oddpulse"),
  );
  const exactScoreEspnMatches = useEspnMatches(exactScoreQuery, p.tab === "exactscore");
  const [goalMatrixDate, setGoalMatrixDate] = useState(today);
  const goalMatrixQuery = useMemo(
    () => ({ leagueId: ALL_LEAGUES, date: goalMatrixDate, days: 7 as const }),
    [goalMatrixDate],
  );
  const goalMatrixEspnMatches = useEspnMatches(goalMatrixQuery, p.tab === "goalmatrix");
  const [ggDate, setGgDate] = useState(today);
  const ggQuery = useMemo(
    () => ({ leagueId: ALL_LEAGUES, date: ggDate, days: 7 as const }),
    [ggDate],
  );
  const ggEspnMatches = useEspnMatches(ggQuery, p.tab === "ggpredict");
  const footballMatches = useMatches(p.apiKey, matchQuery);
  const matches = source === "espn" ? espnMatches : footballMatches;
  const { fixtures, stamp } = matches;
  const results = useActualResults(p.apiKey, p.entries, p.setEntries);
  const ai = useAiSettings();
  const predictions = useMemo(
    () =>
      new Map(
        fixtures.flatMap((f) => {
          if (!f.odds) return [];
          return [[f.id, calculatePrediction(f.odds, fixtureModelOptions(f))] as const];
        }),
      ),
    [fixtures],
  );
  const suggestedTicket = useMemo(() => buildSuggestedTicket(fixtures, 3), [fixtures]);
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
    if (
      (p.tab === "matches" ||
        p.tab === "council" ||
        p.tab === "goalpulse" ||
        p.tab === "marketdesk" ||
        p.tab === "halftimeiq" ||
        p.tab === "oddpulse") &&
      navigator.onLine
    )
      void load(false);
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
          options: fixtureModelOptions(f),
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
  if (p.tab === "council")
    return (
      <CouncilTab
        lang={p.prefs.lang}
        fixtures={fixtures}
        entries={p.entries}
        loadingFixtures={matches.phase !== "idle"}
        onRefreshFixtures={() => {
          setSource("espn");
          setRangeDays(3);
          void espnMatches.load(true);
        }}
        onOpenFixture={(f) => selectedOdds.mutate(f)}
        onOpenSettings={() => p.onTab("settings")}
        onRunCouncil={councilCall}
      />
    );
  if (p.tab === "goalpulse")
    return (
      <GoalPulseTab
        lang={p.prefs.lang}
        fixtures={fixtures}
        entries={p.entries}
        loadingFixtures={matches.phase !== "idle"}
        onRefreshFixtures={() => {
          setSource("espn");
          setRangeDays(7);
          void espnMatches.load(true);
        }}
        onOpenFixture={(f) => selectedOdds.mutate(f)}
        onFetchLive={getGoalPulseLive}
        onFetchDetail={getGoalPulseDetail}
      />
    );
  if (p.tab === "marketdesk")
    return (
      <MarketDeskTab
        lang={p.prefs.lang}
        fixtures={fixtures}
        entries={p.entries}
        loadingFixtures={matches.phase !== "idle"}
        onRefreshFixtures={() => {
          setSource("espn");
          setRangeDays(7);
          void espnMatches.load(true);
        }}
        onOpenFixture={(f) => selectedOdds.mutate(f)}
      />
    );
  if (p.tab === "halftimeiq")
    return (
      <HalfTimeIqTab
        lang={p.prefs.lang}
        fixtures={fixtures}
        entries={p.entries}
        loadingFixtures={matches.phase !== "idle"}
        onRefreshFixtures={() => {
          setSource("espn");
          setRangeDays(7);
          void espnMatches.load(true);
        }}
        onOpenFixture={(f) => selectedOdds.mutate(f)}
        onOpenSettings={() => p.onTab("settings")}
        onRunCouncil={councilCall}
      />
    );
  if (p.tab === "oddpulse")
    return (
      <OddPulseTab
        lang={p.prefs.lang}
        fixtures={fixtures}
        entries={p.entries}
        loadingFixtures={matches.phase !== "idle"}
        onRefreshFixtures={() => {
          setSource("espn");
          setRangeDays(7);
          void espnMatches.load(true);
        }}
        onOpenFixture={(f) => selectedOdds.mutate(f)}
        onFetchLive={getGoalPulseLive}
        onFetchDetail={getGoalPulseDetail}
      />
    );
  if (p.tab === "exactscore")
    return (
      <ExactScoreTab
        lang={p.prefs.lang}
        fixtures={exactScoreEspnMatches.fixtures}
        entries={p.entries}
        loadingFixtures={exactScoreEspnMatches.phase !== "idle"}
        partial={exactScoreEspnMatches.partial}
        hasError={Boolean(exactScoreEspnMatches.problem.problem)}
        onRefreshFixtures={() => {
          const nextDate = today();
          setExactScoreDate(nextDate);
          setSource("espn");
          if (nextDate === exactScoreDate) {
            void exactScoreEspnMatches.load(true);
          }
        }}
        onOpenFixture={(f) => selectedOdds.mutate(f)}
      />
    );
  if (p.tab === "goalmatrix")
    return (
      <GoalMatrixTab
        lang={p.prefs.lang}
        fixtures={goalMatrixEspnMatches.fixtures}
        loadingFixtures={goalMatrixEspnMatches.phase !== "idle"}
        windowStartDate={goalMatrixDate}
        partial={goalMatrixEspnMatches.partial}
        hasError={Boolean(goalMatrixEspnMatches.problem.problem)}
        onShiftWindow={(deltaDays) => setGoalMatrixDate((prev) => addDays(prev, deltaDays))}
        onResetToday={() => {
          const nextDate = today();
          setGoalMatrixDate(nextDate);
          setSource("espn");
          if (nextDate === goalMatrixDate) {
            void goalMatrixEspnMatches.load(true);
          }
        }}
        onRefreshFixtures={() => {
          setSource("espn");
          void goalMatrixEspnMatches.load(true);
        }}
        onOpenFixture={(f) => selectedOdds.mutate(f)}
      />
    );
  if (p.tab === "ggpredict")
    return (
      <GgPredictTab
        lang={p.prefs.lang}
        fixtures={ggEspnMatches.fixtures}
        loadingFixtures={ggEspnMatches.phase !== "idle"}
        geminiKey={
          ai.settings.provider === "gemini" && ai.settings.key ? ai.settings.key : undefined
        }
        onOpenSettings={() => p.onTab("settings")}
        onRefreshFixtures={() => {
          const nextDate = today();
          setGgDate(nextDate);
          setSource("espn");
          if (nextDate === ggDate) {
            void ggEspnMatches.load(true);
          }
        }}
        onOpenFixture={(f) => selectedOdds.mutate(f)}
      />
    );
  if (p.tab === "htft") return <HtFtPrediktTab />;
  if (p.tab === "ticketbuilder") return <TicketBuilderTab lang={p.prefs.lang} />;
  if (p.tab === "courthandball")
    return <CourtHandballTab lang={p.prefs.lang} apiFootballKey={p.apiKey} />;
  if (p.tab === "mathpred") return <MathPredTab lang={p.prefs.lang} />;
  if (p.tab === "xgcore") return <XgCoreTab lang={p.prefs.lang} />;
  if (p.tab === "hoopstotals") return <HoopsTotalsTab lang={p.prefs.lang} />;
  if (p.tab === "corners") return <CornersTab lang={p.prefs.lang} />;
  if (p.tab === "totalix") return <TotalixTab lang={p.prefs.lang} />;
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
                  p.setApiKey(e.target.value.trim(), persistApiKey);
                  setStatus("");
                  setKeyWorks(false);
                }}
                placeholder={t("Paste your personal API key", "Unesite osobni API ključ")}
              />
            </label>
            <p className="muted-copy">
              {t(
                "You can save this key permanently on your device or delete it anytime. Free plans load matches day by day; loading a whole week needs a paid plan.",
                "Ključ možete trajno spremiti na ovom uređaju ili ga obrisati u bilo kojem trenutku. Besplatni paket učitava utakmice dan po dan; cijeli tjedan traži plaćeni paket.",
              )}
            </p>
            {switcher(
              t(
                "Remember API-Football key permanently on this device",
                "Trajno zapamti API-Football ključ na uređaju",
              ),
              persistApiKey,
              (v) => {
                setPersistApiKey(v);
                p.setApiKey(p.apiKey, v);
              },
            )}
            <div className="flex flex-wrap gap-2">
              <button
                className="subtle-button"
                disabled={!p.apiKey || test.isPending}
                onClick={() => test.mutate({ data: { apiKey: p.apiKey } })}
              >
                <Check size={15} />
                {t("Test connection", "Testiraj vezu")}
              </button>
              <button
                type="button"
                className="subtle-button"
                disabled={!p.apiKey}
                onClick={() => {
                  setPersistApiKey(true);
                  p.setApiKey(p.apiKey, true);
                  toast.success(
                    t(
                      "API-Football key saved permanently.",
                      "API-Football ključ je trajno spremljen.",
                    ),
                  );
                }}
              >
                <BookmarkCheck size={15} />
                {t("Save permanently", "Spremi trajno")}
              </button>
              {p.apiKey && (
                <button
                  type="button"
                  className="subtle-button"
                  onClick={() => {
                    p.setApiKey("", persistApiKey);
                    setStatus("");
                    setKeyWorks(false);
                    toast.info(t("API-Football key deleted.", "API-Football ključ je obrisan."));
                  }}
                >
                  <Trash2 size={15} />
                  {t("Delete key", "Obriši ključ")}
                </button>
              )}
            </div>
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
                "Your history and saved API keys stay on this device. Export a CSV backup to restore predictions and all API keys immediately on another browser or device.",
                "Povijest i spremljeni API ključevi čuvaju se na ovom uređaju. Izvezite CSV sigurnosnu kopiju kako biste odmah vratili prognoze i sve API ključeve na drugom uređaju ili pregledniku.",
              )}
            </p>
            {switcher(
              t(
                "Include saved API keys in CSV export",
                "Uključi spremljene API ključeve u CSV izvoz",
              ),
              includeKeysInCsv,
              setIncludeKeysInCsv,
            )}
            <div className="button-row">
              <button
                className="subtle-button"
                disabled={
                  !p.entries.length &&
                  !(
                    includeKeysInCsv &&
                    Boolean(
                      p.apiKey || ai.settings.key || ai.settings.groqKey || ai.settings.searchKey,
                    )
                  )
                }
                onClick={() => {
                  const keysBundle: ExportedKeysConfig | undefined = includeKeysInCsv
                    ? {
                        v: 1,
                        ...(p.apiKey ? { apiFootballKey: p.apiKey } : {}),
                        ai: {
                          provider: ai.settings.provider,
                          key: ai.settings.key,
                          model: ai.settings.model,
                          web: ai.settings.web,
                          remember: true,
                          active: Boolean(ai.settings.key),
                          groqKey: ai.settings.groqKey,
                          searchKey: ai.settings.searchKey,
                        },
                      }
                    : undefined;
                  downloadBlob(
                    new Blob([exportCsv(p.entries, keysBundle)], {
                      type: "text/csv;charset=utf-8",
                    }),
                    "scoreoracle-backup.csv",
                  );
                  toast.success(
                    includeKeysInCsv
                      ? t(
                          "CSV exported with predictions and API keys.",
                          "CSV izvezen s prognozama i API ključevima.",
                        )
                      : t("CSV exported.", "CSV izvezen."),
                  );
                }}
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
                      const bundle = importCsvBundle(await file.text());
                      if (bundle.entries.length) {
                        p.setEntries((x) => mergeEntries(x, bundle.entries));
                      }
                      let keysRestored = 0;
                      if (bundle.keys) {
                        if (bundle.keys.apiFootballKey) {
                          setPersistApiKey(true);
                          p.setApiKey(bundle.keys.apiFootballKey, true);
                          keysRestored++;
                        }
                        if (bundle.keys.ai) {
                          const nextAi = {
                            ...ai.settings,
                            ...bundle.keys.ai,
                            remember: true,
                            active: Boolean(bundle.keys.ai.key),
                          };
                          ai.update(nextAi);
                          writeAiSettings(nextAi);
                          if (nextAi.key) keysRestored++;
                          if (nextAi.groqKey) keysRestored++;
                          if (nextAi.searchKey) keysRestored++;
                        }
                      }
                      toast.success(
                        keysRestored > 0
                          ? t(
                              `${bundle.entries.length} predictions & ${keysRestored} API key(s) imported and activated.`,
                              `Uvezeno prognoza: ${bundle.entries.length} · aktivirano API ključeva: ${keysRestored}.`,
                            )
                          : t(
                              `${bundle.entries.length} predictions imported.`,
                              `${bundle.entries.length} prognoza uvezeno.`,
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
    const realCount = fixtures.filter((f) => f.odds && !f.estimated).length;
    const estCount = fixtures.filter((f) => f.odds && f.estimated).length;
    const q = matchSearch.trim().toLowerCase();
    const visible = fixtures
      .filter((f) => !favoritesOnly || p.favorites.includes(f.id))
      .filter((f) => {
        if (!q) return true;
        return (
          f.home.toLowerCase().includes(q) ||
          f.away.toLowerCase().includes(q) ||
          f.league.toLowerCase().includes(q)
        );
      })
      .filter((f) => {
        if (filterMode === "real") return Boolean(f.odds && !f.estimated);
        if (filterMode === "upcoming") return !f.actual && (!f.status || f.status === "NS");
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "kickoff") return a.kickoff.localeCompare(b.kickoff);
        const pa = predictions.get(a.id);
        const pb = predictions.get(b.id);
        if (sortBy === "confidence") return (pb?.confidence ?? -1) - (pa?.confidence ?? -1);
        if (sortBy === "goals") {
          const ga = pa ? pa.expectedHome + pa.expectedAway : -1;
          const gb = pb ? pb.expectedHome + pb.expectedAway : -1;
          return gb - ga;
        }
        const pickA = pa && a.odds ? (topTicketPicks(pa, a.odds, a.books, 1)[0]?.score ?? -1) : -1;
        const pickB = pb && b.odds ? (topTicketPicks(pb, b.odds, b.books, 1)[0]?.score ?? -1) : -1;
        return pickB - pickA;
      });
    const showApiFallback =
      source === "api-football" &&
      (Boolean(matches.problem.problem) ||
        (fixtures.length > 0 && realCount === 0 && matches.phase === "idle"));

    return (
      <section className="panel tab-panel">
        <div className="panel-heading">
          <div>
            <h2>
              <Search size={20} />
              {t("Match browser", "Pregled utakmica")}
            </h2>
            <p>
              {fixtures.length > 0
                ? t(
                    `${fixtures.length} matches · ${realCount} real odds · ${estCount} statistical estimates`,
                    `${fixtures.length} utakmica · ${realCount} stvarne kvote · ${estCount} statističke procjene`,
                  )
                : t(
                    "Live odds, team form, H2H, and smart ticket picks.",
                    "Kvote uživo, forma ekipa, H2H i pametni tipovi za tiket.",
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
              {t("Start day", "Početni dan")}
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
              <RefreshCw size={15} className={matches.phase !== "idle" ? "animate-spin" : ""} />
              {matches.phase === "matches"
                ? t("Loading…", "Učitavam…")
                : matches.phase === "odds"
                  ? t("Predicting…", "Računam…")
                  : t("Load matches", "Učitaj utakmice")}
            </button>
          </div>
          <div className="button-row flex-wrap">
            {[
              { id: "today", d: today(), days: 1 as const, label: t("Today", "Danas") },
              {
                id: "tomorrow",
                d: addDays(today(), 1),
                days: 1 as const,
                label: t("Tomorrow", "Sutra"),
              },
              { id: "3d", d: today(), days: 3 as const, label: t("Next 3 days", "Iduća 3 dana") },
              { id: "7d", d: today(), days: 7 as const, label: t("Next 7 days", "Idućih 7 dana") },
            ].map((item) => {
              const active = date === item.d && rangeDays === item.days;
              return (
                <button
                  key={item.id}
                  className="subtle-button"
                  aria-pressed={active}
                  onClick={() => {
                    setDate(item.d);
                    setRangeDays(item.days);
                    setWeek(item.days === 7);
                  }}
                >
                  {active && <Check size={14} />}
                  {item.label}
                </button>
              );
            })}
            {predictions.size > 0 && (
              <button className="subtle-button" onClick={saveAll}>
                <BookmarkPlus size={15} />
                {t("Save all to History", "Spremi sve u Povijest")}
              </button>
            )}
          </div>

          {source === "api-football" && !p.apiKey && (
            <div className="notice">
              <p>
                {t(
                  "API-Football needs a personal key. Switch to free ESPN to load live Bet365 odds, form, and H2H without any key.",
                  "API-Football traži osobni ključ. Prebaci se na besplatni ESPN za Bet365 kvote, formu i H2H bez ključa.",
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <button className="primary-button" onClick={() => setSource("espn")}>
                  {t("Use free ESPN odds", "Koristi besplatni ESPN")}
                </button>
                <button className="subtle-button" onClick={() => p.onTab("settings")}>
                  {t("Enter key", "Unesi ključ")}
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          )}

          {showApiFallback && p.apiKey && (
            <div className="notice">
              <p>
                {t(
                  "API-Football did not return bookmaker odds for these matches (common on free plans). Switch to free ESPN for live Bet365 odds and form data.",
                  "API-Football nije vratio kvote za ove utakmice (često na besplatnom paketu). Prebaci se na besplatni ESPN za stvarne Bet365 kvote i formu.",
                )}
              </p>
              <button className="primary-button" onClick={() => setSource("espn")}>
                {t("Switch to ESPN live odds", "Prebaci na ESPN kvote")}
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
          {source === "espn" && espnMatches.partial && (
            <p className="notice" role="status">
              {t(
                "Some ESPN leagues were unavailable. Showing successfully loaded matches.",
                "Dio ESPN liga nije dostupan. Prikazane su uspješno učitane utakmice.",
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

          {suggestedTicket && suggestedTicket.legs.length >= 1 && (
            <div className="mt-4 rounded-xl border border-primary/35 bg-primary/5 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong className="text-xs uppercase tracking-wider text-primary">
                    {t("Smart 2–3 leg ticket selection", "Pametni prijedlog tiketa (2–3 para)")}
                  </strong>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {t(
                      "Ranked by lowest bookmaker margin, highest hit probability, and value edge. Never guaranteed.",
                      "Rangirano po najnižoj marži, najvećoj vjerojatnosti prolaza i value prednosti. Nije garancija.",
                    )}
                  </p>
                </div>
                <div className="text-right text-xs">
                  <div className="font-bold text-foreground tabular-nums">
                    {t("Combined", "Ukupno")}: {percent(suggestedTicket.combinedProbability)}
                  </div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    {t("Fair odd", "Fer kvota")} {suggestedTicket.combinedFairOdd.toFixed(2)}
                    {suggestedTicket.combinedBookOdd !== null
                      ? ` · ${t("Odds", "Kvota")} ${suggestedTicket.combinedBookOdd.toFixed(2)}`
                      : ""}
                  </div>
                </div>
              </div>
              <div className="grid gap-2 md:grid-cols-3">
                {suggestedTicket.legs.map((leg) => (
                  <button
                    key={leg.fixture.id}
                    type="button"
                    className="flex flex-col items-start gap-1 rounded-lg border border-border bg-card/80 p-3 text-left transition hover:border-primary/50"
                    disabled={selectedOdds.isPending || !canLoadMatchOdds(leg.fixture)}
                    onClick={() => selectedOdds.mutate(leg.fixture)}
                  >
                    <span className="text-[11px] text-muted-foreground truncate w-full">
                      {leg.fixture.league} · {t("Score", "Rez")} {leg.predictedScore}
                    </span>
                    <span className="text-xs font-semibold text-foreground truncate w-full">
                      {leg.fixture.home} – {leg.fixture.away}
                    </span>
                    <div className="mt-1 flex w-full items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-primary">
                        {p.prefs.lang === "hr" ? leg.pick.labelHr : leg.pick.labelEn}
                      </span>
                      <span className="tabular-nums font-semibold text-foreground">
                        {percent(leg.pick.probability)}
                        {leg.pick.bookOdd ? ` @${leg.pick.bookOdd.toFixed(2)}` : ""}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {fixtures.length > 0 && (
            <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_160px_170px] items-end">
              <label className="setting-field">
                {t("Search team or league", "Pretraži tim ili ligu")}
                <input
                  type="search"
                  value={matchSearch}
                  onChange={(e) => setMatchSearch(e.target.value)}
                  placeholder={t("e.g. Arsenal, Porto, Premier…", "npr. Arsenal, Porto, Premier…")}
                />
              </label>
              {pick(
                t("Filter", "Filter"),
                filterMode,
                (v) => setFilterMode(v === "real" || v === "upcoming" ? v : "all"),
                [
                  { value: "all", label: t("All matches", "Sve utakmice") },
                  { value: "real", label: t("Real odds only", "Samo stvarne kvote") },
                  { value: "upcoming", label: t("Upcoming only", "Samo nadolazeće") },
                ],
              )}
              {pick(
                t("Sort by", "Sortiraj po"),
                sortBy,
                (v) =>
                  setSortBy(v === "pick" || v === "confidence" || v === "goals" ? v : "kickoff"),
                [
                  { value: "kickoff", label: t("Kick-off time", "Vrijeme početka") },
                  { value: "pick", label: t("Best ticket pick", "Najbolji tip") },
                  { value: "confidence", label: t("Confidence", "Pouzdanost") },
                  { value: "goals", label: t("Expected goals", "Očekivani golovi") },
                ],
              )}
            </div>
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
                {stamp && !favoritesOnly && !matchSearch
                  ? t("No matches on this day.", "Tog dana nema utakmica.")
                  : t("No matching fixtures found.", "Nema utakmica za ovaj filter.")}
              </h3>
              <p>
                {t(
                  "Try 'Next 3 days' or 'Next 7 days' to load upcoming leagues with live odds.",
                  "Klikni 'Iduća 3 dana' ili 'Idućih 7 dana' za nadolazeće lige sa stvarnim kvotama.",
                )}
              </p>
              {rangeDays === 1 && !favoritesOnly && (
                <button
                  className="primary-button mt-2"
                  onClick={() => {
                    setDate(today());
                    setRangeDays(7);
                    setWeek(true);
                  }}
                >
                  {t("Load next 7 days", "Učitaj idućih 7 dana")}
                </button>
              )}
            </div>
          ) : (
            visible.map((f) => {
              const prediction = predictions.get(f.id);
              const topPicks =
                prediction && f.odds ? topTicketPicks(prediction, f.odds, f.books, 2) : [];
              const bestPick = topPicks[0];
              const margin = f.odds
                ? (1 / f.odds.home + 1 / f.odds.draw + 1 / f.odds.away - 1) * 100
                : null;
              const altScores = prediction
                ? prediction.topScores
                    .filter(
                      (s) =>
                        s.home !== prediction.predictedScore.home ||
                        s.away !== prediction.predictedScore.away,
                    )
                    .slice(0, 2)
                : [];
              const sourceLabel = f.estimated
                ? t("Estimated", "Procjena")
                : f.oddsSource === "bet365"
                  ? "Bet365"
                  : f.oddsSource === "median"
                    ? t("Median", "Prosjek")
                    : source === "espn"
                      ? "ESPN"
                      : t("Odds", "Kvote");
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
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground/85">{f.league}</span>
                      <span>·</span>
                      <span>
                        {new Date(f.kickoff).toLocaleString(
                          p.prefs.lang === "hr" ? "hr-HR" : "en-GB",
                          { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" },
                        )}
                      </span>
                      {f.odds && (
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                            f.estimated
                              ? "border-gold/40 text-gold"
                              : "border-primary/35 text-primary"
                          }`}
                        >
                          {sourceLabel}
                          {margin !== null && !f.estimated ? ` · ${margin.toFixed(1)}%` : ""}
                        </span>
                      )}
                      {prediction && (
                        <span className="text-[10px] font-medium text-muted-foreground">
                          {t("Quality", "Kvaliteta")} {prediction.confidence}/100
                        </span>
                      )}
                    </div>
                    <h3 className="mt-0.5">
                      {f.home} <span>vs</span> {f.away}
                    </h3>
                    {(f.homeForm || f.awayForm || f.h2h) && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {f.homeForm && (
                          <FormRow label={f.home} form={f.homeForm} record={f.homeRecord} />
                        )}
                        {f.awayForm && (
                          <FormRow label={f.away} form={f.awayForm} record={f.awayRecord} />
                        )}
                        {f.h2h && (
                          <span className="text-[11px] text-muted-foreground">
                            H2H: <strong className="text-foreground/90 font-normal">{f.h2h}</strong>
                          </span>
                        )}
                      </div>
                    )}
                    {prediction && f.odds ? (
                      <>
                        <div className="fixture-prediction mt-2">
                          <span>{t("Predicted score", "Predviđeni rezultat")}</span>
                          <b>
                            {prediction.predictedScore.home}–{prediction.predictedScore.away}
                          </b>
                          {altScores.length > 0 && (
                            <span className="text-[11px] text-muted-foreground">
                              ({t("alt", "alt")}:{" "}
                              {altScores.map((s) => `${s.home}–${s.away}`).join(" · ")})
                            </span>
                          )}
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            xG {prediction.expectedHome.toFixed(2)}–
                            {prediction.expectedAway.toFixed(2)}
                          </span>
                          {f.actual && (
                            <span className="font-semibold text-foreground">
                              {t("Final", "Stvarno")}: {f.actual.replace("-", "–")}
                            </span>
                          )}
                        </div>
                        <p className="tabular-nums">
                          1 {percent(prediction.homeWin)} · X {percent(prediction.draw)} · 2{" "}
                          {percent(prediction.awayWin)} · {t("O2.5", "V2.5")}{" "}
                          {percent(prediction.over25)} · BTTS {percent(prediction.btts)}
                        </p>
                        {bestPick && (
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-semibold ${
                                bestPick.tier === "value"
                                  ? "border-gold/40 bg-gold/10 text-gold"
                                  : "border-primary/35 bg-primary/10 text-primary"
                              }`}
                            >
                              {t("Best pick", "Najbolji tip")}:{" "}
                              {p.prefs.lang === "hr" ? bestPick.labelHr : bestPick.labelEn} ·{" "}
                              {percent(bestPick.probability)}
                              {bestPick.bookOdd ? ` @${bestPick.bookOdd.toFixed(2)}` : ""}
                              {bestPick.ev !== undefined && bestPick.ev >= 0.01
                                ? ` (+${(bestPick.ev * 100).toFixed(1)}% EV)`
                                : ""}
                            </span>
                            {topPicks[1] && (
                              <span className="text-muted-foreground tabular-nums">
                                {p.prefs.lang === "hr" ? topPicks[1].labelHr : topPicks[1].labelEn}{" "}
                                {percent(topPicks[1].probability)}
                              </span>
                            )}
                          </div>
                        )}
                        <p className="tabular-nums">
                          {f.estimated
                            ? t(
                                "No bookmaker odds yet — estimated from team stats",
                                "Nema kvota kladionica — procjena iz statistike timova",
                              )
                            : [
                                sourceLabel,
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
                            onUse={(odds) =>
                              p.onFixture(
                                completeMatchOdds({
                                  ...f,
                                  odds,
                                  estimated: false,
                                  estimatedMarkets: [],
                                }),
                              )
                            }
                          />
                        )}
                      </>
                    ) : (
                      <p>
                        {f.actual && `${t("Final", "Stvarno")}: ${f.actual.replace("-", "–")} · `}
                        {matches.phase === "odds" && !f.checked && !f.actual
                          ? t("Prediction is loading…", "Prognoza se učitava…")
                          : t(
                              canLoadMatchOdds(f)
                                ? "Click 'Use in calculator' to pull latest odds & form and generate a prediction."
                                : "Pre-match odds are unavailable for this match status.",
                              canLoadMatchOdds(f)
                                ? "Klikni 'U kalkulator' za dohvat kvota, forme i izračun prognoze."
                                : "Za ovaj status utakmice nema kvota prije početka.",
                            )}
                      </p>
                    )}
                  </div>
                  <div className="fixture-actions">
                    <button
                      className="subtle-button"
                      disabled={selectedOdds.isPending || !canLoadMatchOdds(f)}
                      onClick={() => selectedOdds.mutate(f)}
                    >
                      {selectedOdds.isPending && selectedOdds.variables?.id === f.id
                        ? t("Loading…", "Učitavam…")
                        : t("Use in calculator", "U kalkulator")}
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
