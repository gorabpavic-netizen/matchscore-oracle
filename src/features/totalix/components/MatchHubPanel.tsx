import { useEffect, useState } from "react";
import { BarChart3, Loader2, Table2 } from "lucide-react";
import { fetchTotalixStandings } from "../api";
import type { TotalixMatchItem, TotalixStandingsResponse } from "../model/types";

interface Props {
  lang: "en" | "hr";
  match: TotalixMatchItem;
}

export function MatchHubPanel({ lang, match }: Props) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const [view, setView] = useState<"compare" | "standings">("compare");
  const [standings, setStandings] = useState<TotalixStandingsResponse | null>(null);
  const [loadingStandings, setLoadingStandings] = useState(false);
  const [standingsError, setStandingsError] = useState("");

  useEffect(() => {
    setStandings(null);
    setStandingsError("");
  }, [match.id]);

  useEffect(() => {
    if (view !== "standings" || standings) return;
    let cancelled = false;
    setLoadingStandings(true);
    setStandingsError("");
    void fetchTotalixStandings({
      leagueSlug: match.leagueSlug,
      homeTeamId: match.home.teamId,
      awayTeamId: match.away.teamId,
    })
      .then((res) => {
        if (!cancelled) setStandings(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setStandingsError(err instanceof Error ? err.message : "Greška pri učitavanju tablice.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStandings(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, standings, match.leagueSlug, match.home.teamId, match.away.teamId]);

  const metrics = [
    {
      label: t("Possession %", "Posjed lopte %"),
      homeVal: match.home.possessionPct,
      awayVal: match.away.possessionPct,
      suffix: "%",
      digits: 0,
    },
    {
      label: t("Shots / game", "Udarci / utakmici"),
      homeVal: match.home.shotsPerGame,
      awayVal: match.away.shotsPerGame,
      suffix: "",
      digits: 1,
    },
    {
      label: t("Shots on Target", "Udarci u okvir"),
      homeVal: match.home.shotsOnTargetPerGame,
      awayVal: match.away.shotsOnTargetPerGame,
      suffix: "",
      digits: 1,
    },
    {
      label: t("Goals For avg", "Zabijeni golovi / ut."),
      homeVal: match.home.goalsForAvg,
      awayVal: match.away.goalsForAvg,
      suffix: "",
      digits: 2,
    },
    {
      label: t("Goals Against avg", "Primljeni golovi / ut."),
      homeVal: match.home.goalsAgainstAvg,
      awayVal: match.away.goalsAgainstAvg,
      suffix: "",
      digits: 2,
    },
    {
      label: t("Corners Won avg", "Izvedeni korneri / ut."),
      homeVal: match.home.cornersForAvg,
      awayVal: match.away.cornersForAvg,
      suffix: "",
      digits: 1,
    },
    {
      label: t("Crosses / game", "Centaršutevi / ut."),
      homeVal: match.home.crossesAvg,
      awayVal: match.away.crossesAvg,
      suffix: "",
      digits: 1,
    },
    {
      label: t("Fouls / Yellows", "Prekršaji / kartoni"),
      homeVal: match.home.foulsAvg,
      awayVal: match.away.foulsAvg,
      suffix: "",
      digits: 1,
    },
  ];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
        <div>
          <h3 className="text-base font-bold text-foreground">
            {t("Match Hub — Stats & Standings", "Statističko središte (Match Hub)")}
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {match.leagueName} · {match.home.sampleCount}/{match.away.sampleCount}{" "}
            {t("ESPN boxscore samples", "ESPN boxscore uzoraka")}
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-border bg-background/70 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setView("compare")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition whitespace-nowrap shrink-0 ${
              view === "compare"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <BarChart3 size={13} />
            {t("Side-by-Side", "Usporedba momčadi")}
          </button>
          <button
            type="button"
            onClick={() => setView("standings")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition whitespace-nowrap shrink-0 ${
              view === "standings"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Table2 size={13} />
            {t("Standings", "Tablica lige")}
          </button>
        </div>
      </div>

      {view === "compare" ? (
        <div className="space-y-3">
          {/* Team Headers + Form */}
          <div className="flex items-center justify-between gap-3 text-xs pb-1">
            <div>
              <div className="font-bold text-foreground">{match.home.name}</div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {t("Form", "Forma")}: {match.home.form || "—"}
                {match.home.recordSummary ? ` · ${match.home.recordSummary}` : ""}
              </div>
            </div>
            <div className="text-right">
              <div className="font-bold text-foreground">{match.away.name}</div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {t("Form", "Forma")}: {match.away.form || "—"}
                {match.away.recordSummary ? ` · ${match.away.recordSummary}` : ""}
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            {metrics.map((row) => {
              const total = row.homeVal + row.awayVal || 1;
              const homeShare = Math.max(12, Math.min(88, (row.homeVal / total) * 100));
              return (
                <div key={row.label} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between tabular-nums">
                    <span className="font-bold text-emerald-400">
                      {row.homeVal.toFixed(row.digits)}
                      {row.suffix}
                    </span>
                    <span className="text-muted-foreground text-[11px] font-medium">
                      {row.label}
                    </span>
                    <span className="font-bold text-sky-400">
                      {row.awayVal.toFixed(row.digits)}
                      {row.suffix}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-background border border-border/40">
                    <div
                      style={{ width: `${homeShare}%` }}
                      className="bg-emerald-500/80 transition-all"
                    />
                    <div
                      style={{ width: `${100 - homeShare}%` }}
                      className="bg-sky-500/80 transition-all"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {loadingStandings && (
            <div className="flex items-center gap-2 py-8 justify-center text-xs text-muted-foreground">
              <Loader2 size={15} className="animate-spin text-primary" />
              {t("Loading live league standings from ESPN...", "Učitavam tablicu lige s ESPN-a...")}
            </div>
          )}

          {!loadingStandings && standingsError && (
            <p className="text-xs text-rose-400 py-4">{standingsError}</p>
          )}

          {!loadingStandings && !standingsError && standings && standings.rows.length === 0 && (
            <p className="text-xs text-muted-foreground py-4">
              {t(
                "No league table available for this cup or friendly fixture.",
                "Tablica lige nije dostupna za ovaj kup ili prijateljski susret.",
              )}
            </p>
          )}

          {!loadingStandings && standings && standings.rows.length > 0 && (
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="sticky top-0 bg-card border-b border-border/70 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="py-2 px-2">#</th>
                    <th className="py-2 px-2">{t("Team", "Momčad")}</th>
                    <th className="py-2 px-2 text-right">{t("P", "U")}</th>
                    <th className="py-2 px-2 text-right">{t("W", "P")}</th>
                    <th className="py-2 px-2 text-right">{t("D", "N")}</th>
                    <th className="py-2 px-2 text-right">{t("L", "I")}</th>
                    <th className="py-2 px-2 text-right">{t("GD", "GR")}</th>
                    <th className="py-2 px-2 text-right font-bold">{t("Pts", "Bod")}</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.rows.map((r) => (
                    <tr
                      key={`${r.rank}-${r.teamName}`}
                      className={`border-b border-border/40 ${
                        r.isMatchTeam
                          ? "bg-primary/15 font-bold text-foreground"
                          : "text-muted-foreground"
                      }`}
                    >
                      <td className="py-1.5 px-2">{r.rank}</td>
                      <td className="py-1.5 px-2 text-foreground truncate max-w-[160px]">
                        {r.teamName}
                      </td>
                      <td className="py-1.5 px-2 text-right">{r.played}</td>
                      <td className="py-1.5 px-2 text-right">{r.wins}</td>
                      <td className="py-1.5 px-2 text-right">{r.draws}</td>
                      <td className="py-1.5 px-2 text-right">{r.losses}</td>
                      <td className="py-1.5 px-2 text-right">
                        {r.goalDiff > 0 ? `+${r.goalDiff}` : r.goalDiff}
                      </td>
                      <td className="py-1.5 px-2 text-right font-extrabold text-foreground">
                        {r.points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
