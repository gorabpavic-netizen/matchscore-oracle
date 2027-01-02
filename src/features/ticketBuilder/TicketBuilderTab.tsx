import { useState, useEffect, useMemo, useCallback } from "react";
import {
  Ticket,
  Sparkles,
  RefreshCw,
  Layers,
  Calendar,
  Check,
  AlertCircle,
  Download,
} from "lucide-react";
import { toast } from "sonner";
import { useEspnMatches } from "@/lib/useEspnMatches";
import { ALL_LEAGUES } from "@/lib/appData";
import {
  buildMasterTicketFromFixtures,
  type MasterTicket,
  type MasterTicketMarketType,
} from "./ticketBuilderService";

function todayYmd(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function addDaysYmd(ymd: string, days: number): string {
  const dt = new Date(`${ymd}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function TicketBuilderTab({ lang = "hr" }: { lang?: "hr" | "en" }) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const [windowDate, setWindowDate] = useState(todayYmd);
  const espnQuery = useMemo(
    () => ({ leagueId: ALL_LEAGUES, date: windowDate, days: 7 as const }),
    [windowDate],
  );
  const espnMatches = useEspnMatches(espnQuery, true);

  const [activeTab, setActiveTab] = useState<"master20" | "builder" | "archive">("master20");
  const [selectedMarketFilter, setSelectedMarketFilter] = useState<"all" | MasterTicketMarketType>(
    "all",
  );
  const [savedTickets, setSavedTickets] = useState<MasterTicket[]>([]);
  const [selectedLegIds, setSelectedLegIds] = useState<string[]>([]);
  const [customStake, setCustomStake] = useState<number>(10);
  const [confirmClearArchive, setConfirmClearArchive] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem("scoreoracle-master-tickets");
      if (stored) {
        const parsed = JSON.parse(stored) as MasterTicket[];
        if (Array.isArray(parsed)) setSavedTickets(parsed);
      }
    } catch {
      // Ignore
    }
  }, []);

  const persistSavedTickets = useCallback((list: MasterTicket[]) => {
    setSavedTickets(list);
    try {
      localStorage.setItem("scoreoracle-master-tickets", JSON.stringify(list));
    } catch {
      // Ignore
    }
  }, []);

  const masterTicket = useMemo<MasterTicket>(
    () => buildMasterTicketFromFixtures(espnMatches.fixtures, windowDate),
    [espnMatches.fixtures, windowDate],
  );

  const handleSaveMasterTicket = () => {
    if (masterTicket.legs.length === 0) {
      toast.error(t("No legs available to save.", "Nema dostupnih parova za spremanje."));
      return;
    }
    const exists = savedTickets.some((st) => st.weekId === masterTicket.weekId);
    if (exists) {
      const updated = savedTickets.map((st) =>
        st.weekId === masterTicket.weekId ? masterTicket : st,
      );
      persistSavedTickets(updated);
      toast.success(
        t(
          `Ticket for ${masterTicket.weekId} updated in archive.`,
          `Tiket za tjedan ${masterTicket.weekId} ažuriran u arhivi.`,
        ),
      );
    } else {
      persistSavedTickets([masterTicket, ...savedTickets]);
      toast.success(
        t(
          `Master ticket ${masterTicket.weekId} saved to archive!`,
          `Master tiket ${masterTicket.weekId} spremljen u arhivu!`,
        ),
      );
    }
  };

  const filteredMasterLegs = useMemo(() => {
    if (selectedMarketFilter === "all") return masterTicket.legs;
    return masterTicket.legs.filter((l) => l.marketType === selectedMarketFilter);
  }, [masterTicket.legs, selectedMarketFilter]);

  return (
    <section className="panel space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-foreground inline-flex items-center gap-2">
            <Ticket size={22} className="text-primary" />
            {t(
              "Professional Ticket Builder & 20-Leg Master",
              "Profesionalni Tiket Bilder & 20 Parova Master",
            )}
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            {t(
              "Weekly 20-match master ticket powered by ESPN data, Poisson xG modeling, and genuine per-match market ranking (1X2, Double Chance, BTTS, O/U, 1H, Team Goals).",
              "Tjedni master tiket do 20 parova pokretan stvarnim ESPN podacima, Poisson xG modeliranjem i rangiranjem najboljeg tržišta za svaku utakmicu.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-background p-1 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("master20")}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                activeTab === "master20"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              ⭐ Master Tiket (20 Parova)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("builder")}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                activeTab === "builder"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              🛠️ Custom Slažer ({selectedLegIds.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("archive")}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors ${
                activeTab === "archive"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              📂 Arhiva Tjedana ({savedTickets.length})
            </button>
          </div>

          <button
            type="button"
            disabled={espnMatches.phase !== "idle"}
            onClick={() => void espnMatches.load(true)}
            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-border bg-background text-foreground text-xs font-semibold hover:bg-accent/50 transition-colors inline-flex items-center gap-1.5"
          >
            <RefreshCw size={14} className={espnMatches.phase !== "idle" ? "animate-spin" : ""} />
            {t("Refresh ESPN", "Osvježi ESPN")}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 bg-card/60 border border-border rounded-xl p-4">
        <div className="flex items-center gap-2">
          <Calendar size={18} className="text-primary" />
          <div>
            <div className="text-xs font-semibold text-foreground">
              {t("Tjedni raspon (7 dana)", "Tjedni raspon (7 dana)")}: {masterTicket.startDateIso}{" "}
              do {masterTicket.endDateIso}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {t("Active week code", "Aktivna tjedna oznaka")}:{" "}
              <span className="font-bold text-primary">{masterTicket.weekId}</span> ·{" "}
              {masterTicket.legs.length} {t("matches analyzed", "analiziranih parova")}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setWindowDate((prev) => addDaysYmd(prev, -7))}
            className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold hover:bg-accent/40"
          >
            &larr; {t("Prethodni tjedan", "Prethodni tjedan")}
          </button>
          <button
            type="button"
            onClick={() => setWindowDate(todayYmd())}
            className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold hover:bg-accent/40"
          >
            {t("Danas", "Danas")}
          </button>
          <button
            type="button"
            onClick={() => setWindowDate((prev) => addDaysYmd(prev, 7))}
            className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold hover:bg-accent/40"
          >
            {t("Idući tjedan", "Idući tjedan")} &rarr;
          </button>
        </div>
      </div>

      {activeTab === "master20" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-primary/40 bg-gradient-to-br from-primary/10 via-card to-card p-5 space-y-4 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary/20 text-primary text-xs font-bold">
                  <Sparkles size={13} />
                  {t("Professional 20-Match Master Slip", "Profesionalni Master Tiket s 20 Parova")}
                </span>
                <h3 className="text-lg font-bold text-foreground mt-2">
                  Tjedni Megatiket #{masterTicket.weekId}
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t(
                    "Best value picks across 20 fixtures selected via Poisson lambda distributions, xG metrics, and market sharpness validation.",
                    "Najbolji tipovi iz 20 utakmica odabrani putem Poissonove lambda raspodjele, xG metrike i provjere oštrine tržišta.",
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4 bg-background/80 border border-border rounded-xl p-3">
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    {t("Total Odds", "Ukupna kvota")}
                  </div>
                  <div className="text-lg font-extrabold text-primary tabular-nums">
                    {masterTicket.combinedEstimatedOdd > 10000
                      ? masterTicket.combinedEstimatedOdd.toExponential(2)
                      : masterTicket.combinedEstimatedOdd.toLocaleString("hr-HR", {
                          maximumFractionDigits: 1,
                        })}
                  </div>
                </div>
                <div className="h-8 w-px bg-border" />
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    {t("Combined Prob", "Vjerojatnost")}
                  </div>
                  <div className="text-lg font-bold text-foreground tabular-nums">
                    {(masterTicket.combinedProbability * 100).toFixed(3)}%
                  </div>
                </div>
                <div className="h-8 w-px bg-border" />
                <button
                  type="button"
                  onClick={handleSaveMasterTicket}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5"
                >
                  <Download size={14} />
                  {t("Save Ticket", "Spremi u arhivu")}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/60">
              <span className="text-xs font-semibold text-muted-foreground mr-2">
                {t("Filter tržišta", "Filter tržišta")}:
              </span>
              {[
                { key: "all", label: t("All markets", "Sva tržišta") },
                { key: "1x2", label: "1X2" },
                { key: "double_chance", label: t("Double Chance", "Dupla šansa") },
                { key: "btts", label: "GG / BTTS" },
                { key: "over_under_25", label: t("Goals 2.5", "Golovi 2.5") },
                { key: "over_under_15", label: t("Goals 1.5", "Golovi 1.5") },
                { key: "ht_05_goals", label: "1P 0.5+" },
                { key: "ht_15_goals", label: "1P 1.5-" },
                { key: "htft", label: "HT/FT" },
                { key: "team_goals", label: t("Team Goals", "Tim golovi") },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSelectedMarketFilter(item.key as typeof selectedMarketFilter)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    selectedMarketFilter === item.key
                      ? "bg-primary text-primary-foreground"
                      : "bg-accent/40 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {filteredMasterLegs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">
              <AlertCircle size={28} className="mx-auto mb-2 opacity-50" />
              <p>
                {t(
                  "No matches found for this filter or date window. Try refreshing ESPN fixtures.",
                  "Nema pronađenih utakmica za ovaj filter ili tjedan. Pokušajte osvježiti ESPN.",
                )}
              </p>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {filteredMasterLegs.map((leg, index) => {
                const isSelected = selectedLegIds.includes(leg.id);

                return (
                  <div
                    key={leg.id}
                    className={`rounded-xl border transition-all p-4 space-y-3 bg-card ${
                      isSelected
                        ? "border-primary ring-2 ring-primary/20"
                        : "border-border hover:border-primary/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">
                            {index + 1}
                          </span>
                          <span className="text-xs font-semibold text-muted-foreground">
                            {leg.fixture.league} ·{" "}
                            {leg.fixture.kickoff
                              ? new Date(leg.fixture.kickoff).toLocaleString("hr-HR", {
                                  month: "short",
                                  day: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })
                              : ""}
                          </span>
                        </div>
                        <h4 className="text-sm font-bold text-foreground mt-1">
                          {leg.fixture.home} vs {leg.fixture.away}
                        </h4>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedLegIds((prev) =>
                            prev.includes(leg.id)
                              ? prev.filter((id) => id !== leg.id)
                              : [...prev, leg.id],
                          );
                        }}
                        className={`text-xs px-2.5 py-1 rounded-lg border font-semibold transition-colors ${
                          isSelected
                            ? "bg-primary text-primary-foreground border-primary"
                            : "border-border hover:bg-accent/40"
                        }`}
                      >
                        {isSelected
                          ? t("Na custom tiketu", "Dodano")
                          : t("+ Dodaj u tiket", "+ Dodaj")}
                      </button>
                    </div>

                    <div className="rounded-lg bg-accent/20 border border-border/60 p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] uppercase font-bold text-muted-foreground">
                          {lang === "hr" ? leg.marketLabelHr : leg.marketLabelEn}
                        </div>
                        <div className="text-sm font-extrabold text-primary mt-0.5">
                          {lang === "hr" ? leg.selectionHr : leg.selectionEn}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-muted-foreground">
                          {leg.oddIsBookmaker
                            ? t("Book Odd / Prob", "Kladionica / Šansa")
                            : t("Fair Odd / Prob", "Fer kvota / Šansa")}
                        </div>
                        <div className="text-xs font-bold text-foreground tabular-nums">
                          @{leg.estimatedOdd.toFixed(2)} &middot;{" "}
                          {(leg.probability * 100).toFixed(0)}%
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2 text-xs">
                      <p className="text-muted-foreground italic bg-background/50 rounded-lg p-2.5 border border-border/40">
                        💡 {lang === "hr" ? leg.aiRationaleHr : leg.aiRationaleEn}
                      </p>

                      <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1">
                        <span>
                          xG Domaći: <b>{leg.analysisBreakdown.lambdaHome}</b>
                        </span>
                        <span>
                          xG Gost: <b>{leg.analysisBreakdown.lambdaAway}</b>
                        </span>
                        <span>
                          BTTS: <b>{(leg.analysisBreakdown.bttsProb * 100).toFixed(0)}%</b>
                        </span>
                        <span>
                          O/U 2.5: <b>{(leg.analysisBreakdown.over25Prob * 100).toFixed(0)}%</b>
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === "builder" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-foreground">
                  {t("Custom Ticket Builder", "Slažer Custom Tiketa")} ({selectedLegIds.length}{" "}
                  {t("odabranih parova", "parova")})
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t(
                    "Select legs from the Master list to calculate combined system odds and potential payout.",
                    "Odaberite parove s Master liste za izračun ukupne kombinirane kvote i isplate.",
                  )}
                </p>
              </div>
              {selectedLegIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedLegIds([])}
                  className="text-xs text-destructive hover:underline font-semibold"
                >
                  {t("Ukloni sve", "Ukloni sve")}
                </button>
              )}
            </div>

            {selectedLegIds.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">
                <Layers size={28} className="mx-auto mb-2 opacity-50" />
                <p>
                  {t(
                    "No legs selected yet. Go to 'Master Tiket' and click '+ Dodaj' on matches you like.",
                    "Niste odabrali nijedan par. Idite na 'Master Tiket' i kliknite '+ Dodaj' na željene utakmice.",
                  )}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  {masterTicket.legs
                    .filter((l) => selectedLegIds.includes(l.id))
                    .map((leg, idx) => (
                      <div
                        key={leg.id}
                        className="flex items-center justify-between p-3 rounded-lg border border-border bg-background"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-xs font-bold text-muted-foreground">
                            {idx + 1}.
                          </span>
                          <div>
                            <div className="text-xs font-bold text-foreground">
                              {leg.fixture.home} vs {leg.fixture.away}
                            </div>
                            <div className="text-xs text-primary font-semibold">
                              {lang === "hr" ? leg.selectionHr : leg.selectionEn} (@
                              {leg.estimatedOdd.toFixed(2)})
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedLegIds((prev) => prev.filter((id) => id !== leg.id))
                          }
                          className="text-xs text-muted-foreground hover:text-destructive font-bold px-2 py-1"
                        >
                          &times;
                        </button>
                      </div>
                    ))}
                </div>

                <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-foreground flex items-center gap-2">
                      {t("Ulog (€ / kn):", "Ulog (€ / kn):")}
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        value={customStake}
                        onChange={(e) => setCustomStake(Math.max(1, Number(e.target.value)))}
                        className="w-24 rounded-lg border border-border bg-background px-3 py-1 text-xs text-foreground font-bold"
                      />
                    </label>
                    <div className="text-xs text-muted-foreground">
                      {t("Kombinirana vjerojatnost", "Kombinirana vjerojatnost")}:{" "}
                      <b className="text-foreground">
                        {(
                          masterTicket.legs
                            .filter((l) => selectedLegIds.includes(l.id))
                            .reduce((acc, l) => acc * l.probability, 1) * 100
                        ).toFixed(2)}
                        %
                      </b>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-xs text-muted-foreground">
                      {t("Ukupna kvota", "Ukupna kvota")}
                    </div>
                    <div className="text-xl font-black text-primary tabular-nums">
                      @
                      {masterTicket.legs
                        .filter((l) => selectedLegIds.includes(l.id))
                        .reduce((acc, l) => acc * l.estimatedOdd, 1)
                        .toFixed(2)}
                    </div>
                    <div className="text-xs font-bold text-foreground mt-1">
                      {t("Moguća isplata", "Moguća isplata")}:{" "}
                      <span className="text-primary font-extrabold">
                        {(
                          customStake *
                          masterTicket.legs
                            .filter((l) => selectedLegIds.includes(l.id))
                            .reduce((acc, l) => acc * l.estimatedOdd, 1)
                        ).toFixed(2)}{" "}
                        €
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "archive" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-foreground">
              {t("Saved Weekly Master Tickets", "Arhiva spremljenih master tiketa")}
            </h3>
            {savedTickets.length > 0 &&
              (confirmClearArchive ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      persistSavedTickets([]);
                      setConfirmClearArchive(false);
                      toast.info(t("Archive cleared.", "Arhiva obrisana."));
                    }}
                    className="rounded-md bg-destructive px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90"
                  >
                    {t("Confirm clear", "Potvrdi brisanje")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearArchive(false)}
                    className="text-xs text-muted-foreground hover:text-foreground font-semibold"
                  >
                    {t("Cancel", "Odustani")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearArchive(true)}
                  className="text-xs text-destructive hover:underline font-semibold"
                >
                  {t("Clear archive", "Obriši arhivu")}
                </button>
              ))}
          </div>

          {savedTickets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">
              <Ticket size={28} className="mx-auto mb-2 opacity-50" />
              <p>
                {t(
                  "No archived master tickets yet. Click 'Spremi u arhivu' on any master ticket to save it here.",
                  "Nema spremljenih master tiketa. Kliknite 'Spremi u arhivu' na bilo kojem master tiketu.",
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {savedTickets.map((st) => (
                <div
                  key={st.weekId}
                  className="rounded-xl border border-border bg-card p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-primary/20 text-primary">
                        Tjedan #{st.weekId}
                      </span>
                      <span className="text-xs text-muted-foreground ml-2">
                        {st.startDateIso} &ndash; {st.endDateIso} ({st.legs.length} parova)
                      </span>
                    </div>
                    <div className="text-xs font-bold text-foreground">
                      Kvota:{" "}
                      <span className="text-primary">@{st.combinedEstimatedOdd.toFixed(1)}</span>{" "}
                      &middot; Vjeroj: {(st.combinedProbability * 100).toFixed(2)}%
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-border/60 text-xs text-muted-foreground">
                    <span>Spremljeno: {new Date(st.generatedAtIso).toLocaleString("hr-HR")}</span>
                    <button
                      type="button"
                      onClick={() => {
                        persistSavedTickets(savedTickets.filter((x) => x.weekId !== st.weekId));
                        toast.info(t("Ticket removed from archive.", "Tiket uklonjen iz arhive."));
                      }}
                      className="text-destructive hover:underline font-semibold"
                    >
                      {t("Ukloni", "Ukloni")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
