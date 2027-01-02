import { useState } from "react";
import { Activity, Calculator, Scale, ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";
import {
  calcArbitrage,
  calcHedge,
  calcKellyCriterion,
  calcLineMovement,
  calcOddsProbability,
} from "@/lib/ggPredictEngine";

type CalcMode = "arb" | "hedge" | "kelly" | "odds" | "movement";

const num = (raw: string) => {
  const n = Number(raw.trim().replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
};

export function GgProCalculators({ lang }: { lang: "en" | "hr" }) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);

  const [mode, setMode] = useState<CalcMode>("arb");

  // Arbitrage
  const [arbStake, setArbStake] = useState("100");
  const [arbMode, setArbMode] = useState<"2way" | "3way">("2way");
  const [arbOdd1, setArbOdd1] = useState("2.12");
  const [arbOdd2, setArbOdd2] = useState("2.05");
  const [arbOdd3, setArbOdd3] = useState("3.80");

  // Hedge
  const [hedgeBackStake, setHedgeBackStake] = useState("100");
  const [hedgeBackOdd, setHedgeBackOdd] = useState("3.10");
  const [hedgeLayOdd, setHedgeLayOdd] = useState("2.00");

  // Kelly
  const [kellyProb, setKellyProb] = useState("58");
  const [kellyOdd, setKellyOdd] = useState("1.92");
  const [kellyBank, setKellyBank] = useState("1000");
  const [kellyFrac, setKellyFrac] = useState("0.25");

  // Odds -> Prob + EV+
  const [convOdd, setConvOdd] = useState("1.85");
  const [evProb, setEvProb] = useState("58");
  const [evBookOdd, setEvBookOdd] = useState("1.90");

  // Line movement
  const [openOdd, setOpenOdd] = useState("2.25");
  const [curOdd, setCurOdd] = useState("1.88");

  const arbRes = calcArbitrage(
    arbMode === "2way" ? [num(arbOdd1), num(arbOdd2)] : [num(arbOdd1), num(arbOdd2), num(arbOdd3)],
    num(arbStake),
  );
  const hedgeRes = calcHedge(num(hedgeBackStake), num(hedgeBackOdd), num(hedgeLayOdd));
  const kellyRes = calcKellyCriterion(
    num(kellyProb),
    num(kellyOdd),
    num(kellyBank),
    num(kellyFrac),
  );
  const convRes = calcOddsProbability(num(convOdd));
  const evRes = calcKellyCriterion(num(evProb), num(evBookOdd), 100, 0.25);
  const lmRes = calcLineMovement(num(openOdd), num(curOdd));

  const modes: { id: CalcMode; icon: typeof Scale; label: string }[] = [
    { id: "arb", icon: Scale, label: t("Arbitrage", "Arbitraža") },
    { id: "hedge", icon: ShieldCheck, label: "Hedging" },
    { id: "kelly", icon: Calculator, label: t("Kelly Criterion", "Kelly kriterij") },
    { id: "odds", icon: TrendingUp, label: t("Odds → % & EV+", "Kvote → % i EV+") },
    { id: "movement", icon: Activity, label: t("Line Movement", "Kretanje kvota") },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Pro calculators">
        {modes.map((m) => {
          const Icon = m.icon;
          const active = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setMode(m.id)}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-secondary/50 text-foreground hover:bg-secondary"
              }`}
            >
              <Icon size={13} />
              {m.label}
            </button>
          );
        })}
      </div>

      {mode === "arb" && (
        <div className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                {t("Arbitrage Calculator (Surebet)", "Kalkulator arbitraže (Surebet)")}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Checks whether combined implied probabilities are below 100% and splits stakes evenly across outcomes.",
                  "Provjerava je li zbroj impliciranih vjerojatnosti ispod 100% i raspoređuje uloge za jednak povrat.",
                )}
              </p>
            </div>
            <div className="flex rounded-lg border border-border bg-secondary/60 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setArbMode("2way")}
                className={`rounded-md px-2.5 py-1 font-semibold ${
                  arbMode === "2way"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {t("2-way", "2 ishoda")}
              </button>
              <button
                type="button"
                onClick={() => setArbMode("3way")}
                className={`rounded-md px-2.5 py-1 font-semibold ${
                  arbMode === "3way"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {t("3-way (1X2)", "3 ishoda (1X2)")}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Total stake", "Ukupni ulog")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={arbStake}
                onChange={(e) => setArbStake(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Odd 1", "Kvota 1")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={arbOdd1}
                onChange={(e) => setArbOdd1(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">
                {arbMode === "2way" ? t("Odd 2", "Kvota 2") : t("Odd X", "Kvota X")}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={arbOdd2}
                onChange={(e) => setArbOdd2(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            {arbMode === "3way" && (
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t("Odd 2", "Kvota 2")}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={arbOdd3}
                  onChange={(e) => setArbOdd3(e.target.value)}
                  className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
                />
              </label>
            )}
          </div>

          {arbRes.valid && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-secondary/30 p-3.5 sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Market sum", "Zbroj tržišta")}
                </div>
                <div
                  className={`text-lg font-extrabold tabular-nums ${arbRes.isArbitrage ? "text-primary" : "text-destructive"}`}
                >
                  {arbRes.impliedSumPct.toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("ROI / Margin", "Profit / Marža")}
                </div>
                <div
                  className={`text-lg font-extrabold tabular-nums ${arbRes.isArbitrage ? "text-primary" : "text-destructive"}`}
                >
                  {arbRes.profitPct > 0 ? "+" : ""}
                  {arbRes.profitPct.toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Net profit", "Čisti profit")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-foreground">
                  {arbRes.guaranteedProfit > 0 ? "+" : ""}
                  {arbRes.guaranteedProfit.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Stake split", "Raspodjela uloga")}
                </div>
                <div className="text-xs font-bold tabular-nums text-foreground">
                  {arbRes.stakes.map((s, i) => `#${i + 1}: ${s.toFixed(2)}`).join(" · ")}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === "hedge" && (
        <div className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div>
            <h3 className="text-sm font-bold text-foreground">
              {t("Hedging Calculator", "Hedging kalkulator (Osiguranje listića)")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Calculates the exact hedge stake on the opposite outcome to lock equal profit or minimize loss.",
                "Izračunava točan protuulog na suprotni ishod kako biste zaključali jednak profit ili smanjili rizik.",
              )}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Original stake", "Prvi ulog")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={hedgeBackStake}
                onChange={(e) => setHedgeBackStake(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Original odd", "Prva kvota")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={hedgeBackOdd}
                onChange={(e) => setHedgeBackOdd(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">
                {t("Hedge odd (live/opposite)", "Protu-kvota (uživo/suprotno)")}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={hedgeLayOdd}
                onChange={(e) => setHedgeLayOdd(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
          </div>
          {hedgeRes.valid && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-secondary/30 p-3.5 sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Hedge stake", "Protuulog")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-primary">
                  {hedgeRes.hedgeStake.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Total outlay", "Ukupno uloženo")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-foreground">
                  {hedgeRes.totalOutlay.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Guaranteed return", "Zajamčen povrat")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-foreground">
                  {hedgeRes.guaranteedReturn.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Profit (ROI)", "Profit (ROI)")}
                </div>
                <div
                  className={`text-lg font-extrabold tabular-nums ${hedgeRes.guaranteedProfit >= 0 ? "text-primary" : "text-destructive"}`}
                >
                  {hedgeRes.guaranteedProfit >= 0 ? "+" : ""}
                  {hedgeRes.guaranteedProfit.toFixed(2)} ({hedgeRes.roiPct}%)
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === "kelly" && (
        <div className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div>
            <h3 className="text-sm font-bold text-foreground">
              {t("Kelly Criterion Staking", "Kellyjev kriterij uloga")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Uses fractional Kelly (0.25× recommended) capped at 10% to keep variance manageable.",
                "Koristi razlomljeni Kelly (preporuka 0,25×) radi kontrole oscilacija bankrolla.",
              )}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">
                {t("Your probability (%)", "Tvoja vjerojatnost (%)")}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={kellyProb}
                onChange={(e) => setKellyProb(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">
                {t("Bookmaker odd", "Kvota kladionice")}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={kellyOdd}
                onChange={(e) => setKellyOdd(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Bankroll", "Bankroll")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={kellyBank}
                onChange={(e) => setKellyBank(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Fraction", "Udio Kellyja")}</span>
              <select
                value={kellyFrac}
                onChange={(e) => setKellyFrac(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold text-foreground"
              >
                <option value="0.25">0.25× ({t("Safe", "Sigurno")})</option>
                <option value="0.5">0.50× ({t("Half", "Pola")})</option>
                <option value="1">1.00× ({t("Full", "Puni")})</option>
              </select>
            </label>
          </div>
          {kellyRes.valid && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-secondary/30 p-3.5 sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("EV%", "Očekivana vrijednost")}
                </div>
                <div
                  className={`text-lg font-extrabold tabular-nums ${kellyRes.evPct > 0 ? "text-primary" : "text-destructive"}`}
                >
                  {kellyRes.evPct > 0 ? "+" : ""}
                  {kellyRes.evPct.toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Fair odd", "Fer tečaj")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-foreground">
                  {kellyRes.fairOdd.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Recommended %", "Preporuka uloga %")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-primary">
                  {kellyRes.recommendedPct.toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Stake amount", "Iznos uloga")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-foreground">
                  {kellyRes.recommendedStake.toFixed(2)}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === "odds" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-border bg-card p-4">
            <h3 className="text-sm font-bold text-foreground">
              {t("Odds → Probability Converter", "Pretvarač kvota u vjerojatnost")}
            </h3>
            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Decimal odd", "Decimalna kvota")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={convOdd}
                onChange={(e) => setConvOdd(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            {convRes.valid && (
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-secondary/30 p-3 text-center">
                <div>
                  <div className="text-[10px] text-muted-foreground">
                    {t("Implied %", "Vjerojatnost")}
                  </div>
                  <div className="text-base font-extrabold tabular-nums text-primary">
                    {convRes.impliedPct.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground">Fractional</div>
                  <div className="text-base font-extrabold tabular-nums text-foreground">
                    {convRes.fractional}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground">American</div>
                  <div className="text-base font-extrabold tabular-nums text-foreground">
                    {convRes.american}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-border bg-card p-4">
            <h3 className="text-sm font-bold text-foreground">
              {t("EV+ Value Finder", "Pronalazač vrijednosnih oklada (EV+)")}
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t("Model %", "Model %")}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={evProb}
                  onChange={(e) => setEvProb(e.target.value)}
                  className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t("Offered odd", "Ponuđena kvota")}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={evBookOdd}
                  onChange={(e) => setEvBookOdd(e.target.value)}
                  className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
                />
              </label>
            </div>
            {evRes.valid && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 p-3 text-xs tabular-nums">
                <span>
                  {t("Fair", "Fer")}: <strong>{evRes.fairOdd.toFixed(2)}</strong> · Edge:{" "}
                  <strong>
                    {evRes.edgePct > 0 ? "+" : ""}
                    {evRes.edgePct.toFixed(1)}%
                  </strong>
                </span>
                <span
                  className={`font-extrabold ${evRes.evPct >= 2 ? "text-primary" : evRes.evPct > 0 ? "text-gold" : "text-destructive"}`}
                >
                  EV {evRes.evPct > 0 ? "+" : ""}
                  {evRes.evPct.toFixed(1)}% (
                  {evRes.evPct >= 2
                    ? "VALUE ✅"
                    : evRes.evPct > 0
                      ? t("Thin edge", "Mala prednost")
                      : t("No value", "Nema vrijednosti")}
                  )
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {mode === "movement" && (
        <div className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div>
            <h3 className="text-sm font-bold text-foreground">
              {t("Odds / Line Movement Tracker", "Praćenje kretanja koeficijenata")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Compare the opening odd against the current odd to spot steam drops or market drift.",
                "Usporedite početnu i trenutnu kvotu za prepoznavanje naglog pada (steam move) ili rasta kvote.",
              )}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Opening odd", "Početna kvota")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={openOdd}
                onChange={(e) => setOpenOdd(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("Current odd", "Trenutna kvota")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={curOdd}
                onChange={(e) => setCurOdd(e.target.value)}
                className="w-full rounded-lg border border-border bg-input-background px-2.5 py-1.5 text-sm font-semibold tabular-nums text-foreground"
              />
            </label>
          </div>
          {lmRes.valid && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-secondary/30 p-3.5 sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Opening %", "Početna %")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-foreground">
                  {lmRes.openingImpliedPct.toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Current %", "Trenutna %")}
                </div>
                <div className="text-lg font-extrabold tabular-nums text-foreground">
                  {lmRes.currentImpliedPct.toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  {t("Shift (pp)", "Pomak (pp)")}
                </div>
                <div
                  className={`text-lg font-extrabold tabular-nums ${lmRes.shiftPp > 0 ? "text-primary" : lmRes.shiftPp < 0 ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {lmRes.shiftPp > 0 ? "+" : ""}
                  {lmRes.shiftPp.toFixed(1)} pp
                </div>
              </div>
              <div className="flex items-center">
                {lmRes.signal === "sharp_drop" && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-primary/20 px-2.5 py-1 text-xs font-bold text-primary">
                    <TrendingDown size={13} />
                    {t("Steam drop!", "Nagao pad!")}
                  </span>
                )}
                {lmRes.signal === "moderate_drop" && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-gold/20 px-2.5 py-1 text-xs font-bold text-gold">
                    <TrendingDown size={13} />
                    {t("Shortening", "Blagi pad")}
                  </span>
                )}
                {lmRes.signal === "drift" && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-destructive/20 px-2.5 py-1 text-xs font-bold text-destructive">
                    <TrendingUp size={13} />
                    {t("Drifting up", "Kvota raste")}
                  </span>
                )}
                {lmRes.signal === "flat" && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                    {t("Stable", "Stabilno")}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
