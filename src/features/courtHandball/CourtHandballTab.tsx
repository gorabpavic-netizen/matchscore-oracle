import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Copy,
  Flame,
  Info,
  KeyRound,
  RefreshCw,
  Save,
  TrendingDown,
  TrendingUp,
  Trophy,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { COURT_HANDBALL_MIN_DATE, addDaysYmd, formatZagrebDate } from "./model/totalsEngine";
import type {
  DailyCourtHandballResponse,
  SavedDailyCourtTicket,
  TotalsPrediction,
} from "./model/types";
import { fetchDailyCourtHandball, readHandballApiKey, writeHandballApiKey } from "./api";

const ARCHIVE_STORAGE_KEY = "scoreoracle-court-handball-archive";

function formatZagrebTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "--:--";
  return new Intl.DateTimeFormat("hr-HR", {
    timeZone: "Europe/Zagreb",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
}

function formatZagrebDayShort(ymd: string, lang: "hr" | "en" = "hr"): string {
  const dt = new Date(`${ymd}T12:00:00Z`);
  if (!Number.isFinite(dt.getTime())) return ymd;
  return new Intl.DateTimeFormat(lang === "hr" ? "hr-HR" : "en-GB", {
    timeZone: "Europe/Zagreb",
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(dt);
}

function readArchive(): SavedDailyCourtTicket[] {
  try {
    const raw = localStorage.getItem(ARCHIVE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedDailyCourtTicket[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeArchive(list: SavedDailyCourtTicket[]): void {
  try {
    localStorage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(list.slice(0, 60)));
  } catch {
    // Ignore blocked storage
  }
}

function PickCard({
  pick,
  index,
  lang,
}: {
  pick: TotalsPrediction;
  index: number;
  lang: "hr" | "en";
}) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const isOver = pick.recommendedSide === "over";
  const oddDisplay = pick.bookOdd ?? pick.fairOdd;
  const isBasket = pick.game.sport === "basketball";
  const probPct = Math.round(pick.pickProb * 100);
  const tierColor =
    pick.tier === "A"
      ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
      : pick.tier === "B"
        ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
        : "bg-muted text-muted-foreground border-border";

  return (
    <article className="rounded-xl border border-border/80 bg-card/80 p-3.5 sm:p-4 transition hover:border-primary/40 flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground mb-1">
            <span className="font-bold text-foreground/80">#{index + 1}</span>
            <span className="truncate font-medium text-primary/90">{pick.game.leagueName}</span>
            <span>·</span>
            <span>{formatZagrebDayShort(pick.game.dateZagreb, lang)}</span>
            <span>{formatZagrebTime(pick.game.kickoffIso)}</span>
            {pick.game.statusKind === "live" && (
              <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-400">
                {t("LIVE", "UŽIVO")}
              </span>
            )}
            {pick.game.statusKind === "finished" &&
              pick.game.homeScore !== null &&
              pick.game.awayScore !== null && (
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground/80">
                  {pick.game.homeScore}:{pick.game.awayScore} (
                  {pick.game.homeScore + pick.game.awayScore})
                </span>
              )}
          </div>
          <h4 className="text-sm sm:text-base font-bold text-foreground leading-snug">
            {pick.game.homeTeamName} <span className="text-muted-foreground font-normal">vs</span>{" "}
            {pick.game.awayTeamName}
          </h4>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${tierColor}`}>
            {t("Tier", "Klasa")} {pick.tier}
          </span>
          <span className="rounded-md border border-border bg-background/60 px-2 py-0.5 text-[11px] font-bold text-foreground">
            {pick.convictionScore}/100
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/8 px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
              isOver ? "bg-emerald-500/20 text-emerald-400" : "bg-sky-500/20 text-sky-400"
            }`}
          >
            {isOver ? <TrendingUp size={15} /> : <TrendingDown size={15} />}
          </span>
          <div className="min-w-0">
            <div className="text-sm font-extrabold text-foreground leading-tight">
              {lang === "hr" ? pick.labelHr : pick.labelEn}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {pick.lineIsMarket
                ? `${pick.game.oddsProvider ?? t("Market", "Tržište")} ${t("line", "linija")}${
                    pick.lineMove !== null && Math.abs(pick.lineMove) >= 0.5
                      ? ` (${pick.lineMove > 0 ? `+${pick.lineMove}` : pick.lineMove} ${t("from open", "od otvaranja")})`
                      : ""
                  }`
                : t(
                    "Model fair line (no bookmaker feed)",
                    "Poštena linija modela (nema kvote kladionice)",
                  )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 text-right shrink-0">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {t("Prob", "Vjerojat.")}
            </div>
            <div className="text-sm font-extrabold text-primary">{probPct}%</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {pick.bookOdd !== null ? t("Odd", "Kvota") : t("Fair", "Fer")}
            </div>
            <div className="text-sm font-extrabold text-foreground">{oddDisplay.toFixed(2)}</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="rounded-lg bg-background/50 border border-border/60 px-2.5 py-1.5">
          <div className="text-[10px] text-muted-foreground">
            {isBasket
              ? t("Proj. incl. OT", "Projekcija s OT")
              : t("Proj. 60 min", "Projekcija 60 min")}
          </div>
          <div className="font-bold text-foreground">
            {pick.projectedTotal.toFixed(1)} {isBasket ? "pts" : "gol."}
          </div>
        </div>
        {isBasket ? (
          <div className="rounded-lg bg-background/50 border border-border/60 px-2.5 py-1.5">
            <div className="text-[10px] text-muted-foreground">{t("OT risk", "OT rizik")}</div>
            <div className="font-bold text-amber-400">
              {(pick.otProb * 100).toFixed(1)}% (+{pick.otExpectedPts.toFixed(1)})
            </div>
          </div>
        ) : (
          <div className="rounded-lg bg-background/50 border border-border/60 px-2.5 py-1.5">
            <div className="text-[10px] text-muted-foreground">{t("Split", "Omjer")}</div>
            <div className="font-bold text-foreground">
              {pick.modelHomeProj.toFixed(1)} : {pick.modelAwayProj.toFixed(1)}
            </div>
          </div>
        )}
        <div className="rounded-lg bg-background/50 border border-border/60 px-2.5 py-1.5">
          <div className="text-[10px] text-muted-foreground">EV / Edge</div>
          <div
            className={`font-bold ${
              (pick.evPct ?? 0) > 0
                ? "text-emerald-400"
                : pick.evPct === null
                  ? "text-muted-foreground"
                  : "text-foreground/80"
            }`}
          >
            {pick.evPct !== null ? `${pick.evPct > 0 ? "+" : ""}${pick.evPct.toFixed(1)}%` : "—"}
          </div>
        </div>
        <div className="rounded-lg bg-background/50 border border-border/60 px-2.5 py-1.5">
          <div className="text-[10px] text-muted-foreground">{t("Sample", "Uzorak")}</div>
          <div className="font-bold text-foreground">
            {pick.sampleGamesHome} / {pick.sampleGamesAway}
          </div>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        {lang === "hr" ? pick.rationaleHr : pick.rationaleEn}
      </p>

      {pick.skipWarningHr && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-1.5 text-[11px] text-amber-300">
          {pick.skipWarningHr}
        </div>
      )}
    </article>
  );
}

export function CourtHandballTab({
  lang = "hr",
  apiFootballKey = "",
}: {
  lang?: "hr" | "en";
  apiFootballKey?: string;
}) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const todayZagreb = useMemo(() => formatZagrebDate(new Date()), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayZagreb);
  const [windowMode, setWindowMode] = useState<"day" | "week">("day");
  const [viewMode, setViewMode] = useState<"daily" | "archive">("daily");
  const [handballKeyInput, setHandballKeyInput] = useState<string>("");
  const [savedHandballKey, setSavedHandballKey] = useState<string>("");
  const [showKeyBox, setShowKeyBox] = useState<boolean>(false);

  const [data, setData] = useState<DailyCourtHandballResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [archive, setArchive] = useState<SavedDailyCourtTicket[]>([]);

  useEffect(() => {
    const stored = readHandballApiKey();
    if (stored) {
      setHandballKeyInput(stored);
      setSavedHandballKey(stored);
    }
    setArchive(readArchive());
  }, []);

  const effectiveKey = savedHandballKey || apiFootballKey.trim() || undefined;

  const loadTickets = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchDailyCourtHandball({
          dateZagreb: selectedDate,
          handballWindowMode: windowMode,
          ...(effectiveKey ? { handballApiKey: effectiveKey } : {}),
          forceRefresh,
        });
        setData(res);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : lang === "hr"
              ? "Greška pri dohvaćanju dnevnog tiketa."
              : "Failed to load daily ticket.",
        );
      } finally {
        setLoading(false);
      }
    },
    [selectedDate, windowMode, effectiveKey, lang],
  );

  useEffect(() => {
    void loadTickets(false);
  }, [loadTickets]);

  const handleSaveKey = () => {
    const clean = handballKeyInput.trim();
    writeHandballApiKey(clean);
    setSavedHandballKey(clean);
    toast.success(
      clean
        ? t(
            "API-Sports handball key saved locally.",
            "API-Sports rukometni ključ spremljen na uređaju.",
          )
        : t("Handball API key cleared.", "Rukometni ključ uklonjen."),
    );
    setShowKeyBox(false);
  };

  const handleSaveArchive = () => {
    if (!data) return;
    if (data.basketballPicks.length === 0 && data.handballPicks.length === 0) {
      toast.info(t("No picks to save.", "Nema parova za spremanje."));
      return;
    }
    const ticket: SavedDailyCourtTicket = {
      id: `${data.targetDateZagreb}-${Date.now()}`,
      dateZagreb: data.targetDateZagreb,
      savedAtIso: new Date().toISOString(),
      basketballPicks: data.basketballPicks.map((p) => ({
        id: p.game.id,
        leagueName: p.game.leagueName,
        homeTeamName: p.game.homeTeamName,
        awayTeamName: p.game.awayTeamName,
        kickoffIso: p.game.kickoffIso,
        labelHr: p.labelHr,
        lineUsed: p.lineUsed,
        projectedTotal: p.projectedTotal,
        otProb: p.otProb,
        pickProb: p.pickProb,
        odd: p.bookOdd ?? p.fairOdd,
      })),
      handballPicks: data.handballPicks.map((p) => ({
        id: p.game.id,
        leagueName: p.game.leagueName,
        homeTeamName: p.game.homeTeamName,
        awayTeamName: p.game.awayTeamName,
        kickoffIso: p.game.kickoffIso,
        labelHr: p.labelHr,
        lineUsed: p.lineUsed,
        projectedTotal: p.projectedTotal,
        pickProb: p.pickProb,
        odd: p.bookOdd ?? p.fairOdd,
      })),
      combinedFairOdd: data.combinedFairOdd,
      combinedProb: data.combinedProb,
    };
    const next = [ticket, ...archive.filter((a) => a.dateZagreb !== ticket.dateZagreb)].slice(
      0,
      60,
    );
    setArchive(next);
    writeArchive(next);
    toast.success(t("Daily ticket saved to archive.", "Dnevni tiket spremljen u arhivu."));
  };

  const handleCopyTicket = async () => {
    if (!data) return;
    const lines: string[] = [
      `🏀🤾 ScoreOracle — Dnevni tiket (${formatZagrebDayShort(data.targetDateZagreb, lang)}, Europe/Zagreb)`,
      "",
    ];
    if (data.basketballPicks.length > 0) {
      lines.push("🏀 KOŠARKA (zbroj poena uključujući produžetke):");
      data.basketballPicks.forEach((p, i) => {
        lines.push(
          `${i + 1}. ${p.game.homeTeamName} - ${p.game.awayTeamName} (${p.game.leagueName}, ${formatZagrebTime(p.game.kickoffIso)}) → ${p.labelHr} | Proj: ${p.projectedTotal} (OT ${(p.otProb * 100).toFixed(1)}%) | ${Math.round(p.pickProb * 100)}% @ ${(p.bookOdd ?? p.fairOdd).toFixed(2)}`,
        );
      });
      lines.push("");
    }
    if (data.handballPicks.length > 0) {
      lines.push("🤾 RUKOMET (zbroj golova više/manje):");
      data.handballPicks.forEach((p, i) => {
        lines.push(
          `${i + 1}. ${p.game.homeTeamName} - ${p.game.awayTeamName} (${p.game.leagueName}, ${formatZagrebTime(p.game.kickoffIso)}) → ${p.labelHr} | Proj: ${p.projectedTotal} | ${Math.round(p.pickProb * 100)}% @ ${(p.bookOdd ?? p.fairOdd).toFixed(2)}`,
        );
      });
      lines.push("");
    }
    if (data.combinedFairOdd !== null) {
      lines.push(`Kombinirana fer kvota: ${data.combinedFairOdd.toFixed(2)}`);
    }
    lines.push("Statistička procjena na stvarnim podacima (2026+). Nije jamstvo dobitka.");
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.success(t("Ticket copied to clipboard.", "Tiket kopiran u međuspremnik."));
    } catch {
      toast.error(t("Clipboard unavailable.", "Međuspremnik nije dostupan."));
    }
  };

  const canGoPrev = selectedDate > COURT_HANDBALL_MIN_DATE;

  return (
    <section className="panel tab-panel space-y-5">
      <div className="panel-heading flex-wrap gap-3">
        <div>
          <h2 className="flex items-center gap-2">
            <Trophy size={20} className="text-primary" />
            {t("Basketball & Handball Daily Builder", "Košarka & Rukomet — Dnevni tiket")}
          </h2>
          <p>
            {t(
              "5 basketball totals incl. OT (ESPN) + 5 handball goals O/U daily · Europe/Zagreb · 2026+",
              "5 košarkaških parova (zbroj poena s produžecima, ESPN) + 5 rukometnih parova (zbroj golova više/manje) dnevno · Europe/Zagreb · 2026+",
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewMode("daily")}
            className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
              viewMode === "daily"
                ? "border-primary bg-primary/20 text-primary"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("Daily Ticket", "Dnevni tiket")}
          </button>
          <button
            type="button"
            onClick={() => setViewMode("archive")}
            className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition flex items-center gap-1.5 ${
              viewMode === "archive"
                ? "border-primary bg-primary/20 text-primary"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <Archive size={13} />
            {t("Archive", "Arhiva")} ({archive.length})
          </button>
        </div>
      </div>

      {viewMode === "archive" ? (
        <div className="space-y-3">
          {archive.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {t(
                "No saved daily tickets yet. Save today's ticket from the main view.",
                "Još nema spremljenih dnevnih tiketa. Spremite današnji tiket s glavnog prikaza.",
              )}
            </div>
          ) : (
            archive.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-border bg-card/80 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-foreground">
                      {formatZagrebDayShort(item.dateZagreb, lang)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {item.basketballPicks.length} {t("basket", "košarka")} +{" "}
                      {item.handballPicks.length} {t("handball", "rukomet")}
                      {item.combinedFairOdd
                        ? ` · ${t("Fair odd", "Fer kvota")} ${item.combinedFairOdd.toFixed(2)}`
                        : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = archive.filter((a) => a.id !== item.id);
                      setArchive(next);
                      writeArchive(next);
                    }}
                    className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-rose-400 transition"
                    aria-label={t("Delete ticket", "Obriši tiket")}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                  {item.basketballPicks.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-lg bg-background/60 border border-border/60 px-3 py-2"
                    >
                      <span className="font-semibold text-foreground">
                        {p.homeTeamName} - {p.awayTeamName}
                      </span>
                      <div className="text-primary font-bold">
                        {p.labelHr} · @{p.odd.toFixed(2)}
                      </div>
                    </div>
                  ))}
                  {item.handballPicks.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-lg bg-background/60 border border-border/60 px-3 py-2"
                    >
                      <span className="font-semibold text-foreground">
                        {p.homeTeamName} - {p.awayTeamName}
                      </span>
                      <div className="text-emerald-400 font-bold">
                        {p.labelHr} · @{p.odd.toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <>
          {/* Controls bar */}
          <div className="rounded-xl border border-border bg-card/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!canGoPrev || loading}
                onClick={() =>
                  setSelectedDate((d) => {
                    const prev = addDaysYmd(d, -1);
                    return prev < COURT_HANDBALL_MIN_DATE ? COURT_HANDBALL_MIN_DATE : prev;
                  })
                }
                className="rounded-lg border border-border bg-background/70 p-2 text-foreground hover:border-primary/50 disabled:opacity-40"
                aria-label={t("Previous day", "Prethodni dan")}
              >
                <ChevronLeft size={15} />
              </button>

              <label className="inline-flex items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-semibold text-foreground">
                <Calendar size={14} className="text-primary" />
                <input
                  type="date"
                  min={COURT_HANDBALL_MIN_DATE}
                  value={selectedDate}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v && v >= COURT_HANDBALL_MIN_DATE) setSelectedDate(v);
                  }}
                  className="bg-transparent outline-none text-foreground"
                />
              </label>

              <button
                type="button"
                disabled={loading}
                onClick={() => setSelectedDate((d) => addDaysYmd(d, 1))}
                className="rounded-lg border border-border bg-background/70 p-2 text-foreground hover:border-primary/50 disabled:opacity-40"
                aria-label={t("Next day", "Sljedeći dan")}
              >
                <ChevronRight size={15} />
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => setSelectedDate(todayZagreb)}
                className="rounded-lg border border-border bg-background/70 px-2.5 py-1.5 text-xs font-bold text-foreground hover:border-primary/50"
              >
                {t("Today", "Danas")}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadTickets(true)}
                disabled={loading}
                className="rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/50 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
                {t("Refresh", "Osvježi")}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyTicket()}
                disabled={!data || loading}
                className="rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-bold text-foreground hover:border-primary/50 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Copy size={13} />
                {t("Copy", "Kopiraj")}
              </button>
              <button
                type="button"
                onClick={handleSaveArchive}
                disabled={!data || loading}
                className="rounded-lg border border-primary/40 bg-primary/15 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/25 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save size={13} />
                {t("Save ticket", "Spremi tiket")}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-300">
              {error}
            </div>
          )}

          {/* Master summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-border bg-card/80 p-3.5">
              <div className="text-[11px] text-muted-foreground">
                {t("Basketball picks", "Košarka parovi")}
              </div>
              <div className="mt-1 text-2xl font-black text-foreground">
                {data?.basketballPicks.length ?? 0}
                <span className="text-sm font-semibold text-muted-foreground"> / 5</span>
              </div>
              <div className="text-[11px] text-primary mt-0.5">
                {data
                  ? `${data.basketballPoolCount} ${t("ESPN games", "ESPN utakmica")}`
                  : t("Loading...", "Učitavanje...")}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card/80 p-3.5">
              <div className="text-[11px] text-muted-foreground">
                {t("Handball picks", "Rukomet parovi")}
              </div>
              <div className="mt-1 text-2xl font-black text-foreground">
                {data?.handballPicks.length ?? 0}
                <span className="text-sm font-semibold text-muted-foreground"> / 5</span>
              </div>
              <div className="text-[11px] text-emerald-400 mt-0.5">
                {data?.handballStatus.sourceUsed === "api-sports"
                  ? t("API-Sports live", "API-Sports uživo")
                  : data?.handballStatus.sourceUsed === "thesportsdb"
                    ? "TheSportsDB"
                    : t("No games / needs key", "Nema parova / ključ")}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card/80 p-3.5">
              <div className="text-[11px] text-muted-foreground">
                {t("Combined fair odd", "Kombinirana fer kvota")}
              </div>
              <div className="mt-1 text-2xl font-black text-primary">
                {data?.combinedFairOdd ? data.combinedFairOdd.toFixed(2) : "—"}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {data?.combinedBookOdd
                  ? `${t("Bookmaker", "Kladionica")}: ${data.combinedBookOdd.toFixed(2)}`
                  : t("Model fair multiplier", "Fer umnožak modela")}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card/80 p-3.5">
              <div className="text-[11px] text-muted-foreground">
                {t("Date (Zagreb)", "Datum (Zagreb)")}
              </div>
              <div className="mt-1 text-base font-black text-foreground leading-tight">
                {formatZagrebDayShort(selectedDate, lang)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">Europe/Zagreb · 2026+</div>
            </div>
          </div>

          {loading && !data ? (
            <div className="rounded-xl border border-border bg-card/60 p-10 text-center text-sm text-muted-foreground">
              <RefreshCw size={22} className="mx-auto mb-2 animate-spin text-primary" />
              {t(
                "Loading real ESPN basketball & handball fixtures...",
                "Dohvaćam stvarne utakmice i izračunavam OT projekcije...",
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              {/* Basketball Column */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-border/70">
                  <div>
                    <h3 className="text-base font-extrabold text-foreground flex items-center gap-2">
                      <Flame size={17} className="text-amber-400" />
                      {t(
                        "Basketball — Top 5 (incl. Overtime)",
                        "Košarka — Top 5 (uključujući produžetke)",
                      )}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "ESPN API · KenPom-style pace model + explicit OT mixture probability",
                        "ESPN API · Tempo-prilagođeni model + eksplicitni rizik produžetaka i DraftKings linije",
                      )}
                    </p>
                  </div>
                  <span className="rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[11px] font-bold text-amber-400">
                    ESPN
                  </span>
                </div>

                {data && data.basketballPicks.length > 0 ? (
                  <div className="space-y-3">
                    {data.basketballPicks.map((pick, idx) => (
                      <PickCard key={pick.game.id} pick={pick} index={idx} lang={lang} />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                    {t(
                      "No basketball games found on ESPN for this Zagreb date.",
                      "Nema košarkaških utakmica na ESPN-u za odabrani zagrebački datum.",
                    )}
                  </div>
                )}
              </div>

              {/* Handball Column */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-border/70">
                  <div>
                    <h3 className="text-base font-extrabold text-foreground flex items-center gap-2">
                      <Trophy size={17} className="text-emerald-400" />
                      {t(
                        "Handball — Top 5 (Total Goals O/U)",
                        "Rukomet — Top 5 (zbroj golova više/manje)",
                      )}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "Recency-weighted league attack/defense ratings (σ=6.4 goals)",
                        "Vremenski ponderirani napad/obrana liga (σ=6.4 golova) · bez lažnih parova",
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWindowMode((m) => (m === "day" ? "week" : "day"))}
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-bold transition ${
                        windowMode === "week"
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                          : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {windowMode === "week"
                        ? t("Next 7 days ✓", "Najbližih 7 dana ✓")
                        : t("Next 7 days", "Najbližih 7 dana")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowKeyBox((v) => !v)}
                      className="rounded-md border border-border bg-background/60 px-2 py-0.5 text-[11px] font-bold text-foreground hover:border-primary/50 inline-flex items-center gap-1"
                    >
                      <KeyRound size={11} />
                      API
                    </button>
                  </div>
                </div>

                {/* Honest Handball Provider Notice */}
                {data && (
                  <div className="rounded-xl border border-sky-500/25 bg-sky-500/8 p-3 text-xs text-sky-100/90 flex items-start gap-2.5">
                    <Info size={15} className="text-sky-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 flex-1 min-w-0">
                      <p className="leading-relaxed">
                        {lang === "hr" ? data.handballStatus.noteHr : data.handballStatus.noteEn}
                      </p>
                      {data.handballStatus.needsApiKey && !showKeyBox && (
                        <button
                          type="button"
                          onClick={() => setShowKeyBox(true)}
                          className="font-bold text-sky-300 underline hover:text-sky-200"
                        >
                          {t("Add free API-Sports key →", "Unesi besplatni API-Sports ključ →")}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {showKeyBox && (
                  <div className="rounded-xl border border-border bg-card p-3.5 space-y-2">
                    <div className="text-xs font-bold text-foreground">
                      {t(
                        "API-Sports Handball key (stored only in your browser)",
                        "API-Sports Handball ključ (sprema se isključivo u vaš preglednik)",
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {t(
                        "Your existing API-Football/API-Sports key works automatically if already set in Settings. Free plan gives 100 requests/day.",
                        "Ako već imate API-Sports / API-Football ključ u Postavkama, koristi se automatski. Besplatni paket nudi 100 zahtjeva dnevno.",
                      )}
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={handballKeyInput}
                        onChange={(e) => setHandballKeyInput(e.target.value)}
                        placeholder="x-apisports-key..."
                        className="flex-1 min-w-0 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
                      />
                      <button
                        type="button"
                        onClick={handleSaveKey}
                        className="rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:opacity-90"
                      >
                        {t("Save", "Spremi")}
                      </button>
                    </div>
                  </div>
                )}

                {data && data.handballPicks.length > 0 ? (
                  <div className="space-y-3">
                    {data.handballPicks.map((pick, idx) => (
                      <PickCard key={pick.game.id} pick={pick} index={idx} lang={lang} />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border p-6 text-center space-y-2 text-sm text-muted-foreground">
                    <p>
                      {t(
                        "No real handball matches available for this filter. We never display fabricated pairs.",
                        "Trenutno nema stvarnih rukometnih utakmica za odabrani datum/izvor. Aplikacija nikada ne prikazuje izmišljene parove.",
                      )}
                    </p>
                    {windowMode === "day" && (
                      <button
                        type="button"
                        onClick={() => setWindowMode("week")}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-400 hover:bg-emerald-500/25"
                      >
                        {t("Show next 7 days", "Prikaži najbližih 7 dana")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Methodology footer */}
          <div className="rounded-xl border border-border/70 bg-background/40 p-3.5 text-[11px] text-muted-foreground leading-relaxed">
            <strong className="text-foreground">
              {t("Model methodology:", "Metodologija izračuna:")}
            </strong>{" "}
            {t(
              "Basketball uses recency-weighted (28d half-life) empirical-Bayes team ratings blended with a KenPom-style multiplicative pace projection, an explicit Overtime probability & geometric multi-OT tail, OT-mixture Normal CDF, and DraftKings devigged odds with steam/CLV line movement adjustment. Handball uses recency-weighted (45d half-life) league-adjusted attack/defense ratings with an over-dispersed Normal model (σ=6.4 goals). All dates strictly follow Europe/Zagreb from 2026-01-01 onwards. Statistical estimates only, not betting advice.",
              "Košarka koristi vremenski ponderirane (poluvrijeme 28 dana) empirijski-Bayesovske ocjene napada/obrane spojene s multiplikativnim tempom (KenPom pristup), eksplicitnom vjerojatnošću produžetka (uklj. višestruke produžetke), dvokomponentnom OT-mješavinom Normalne CDF i devigiranim DraftKings kvotama s pomakom linije. Rukomet koristi vremenski ponderirane (poluvrijeme 45 dana) ligaške ocjene napada/obrane s over-disperziranim modelom golova (σ=6.4). Svi datumi prate Europe/Zagreb od 01.01.2026. nadalje.",
            )}
          </div>
        </>
      )}
    </section>
  );
}
