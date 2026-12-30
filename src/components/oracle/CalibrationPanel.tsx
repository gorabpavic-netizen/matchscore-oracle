import { useMemo } from "react";
import { type Entry } from "@/lib/appData";
import { evaluateCalibration, fitCalibrationProfile } from "@/lib/calibration";

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

export function CalibrationPanel({ entries, lang }: { entries: Entry[]; lang: "en" | "hr" }) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const report = useMemo(() => evaluateCalibration(entries), [entries]);
  const fitted = useMemo(() => fitCalibrationProfile(entries), [entries]);

  if (report.settled === 0) {
    return (
      <p className="notice" role="status">
        {t(
          "Calibration appears automatically once at least one prediction has a real final score.",
          "Kalibracija se prikazuje automatski čim barem jedna prognoza ima stvarni konačni rezultat.",
        )}
      </p>
    );
  }

  return (
    <div style={{ display: "grid", gap: 14, marginTop: 14 }}>
      <div className="accuracy-cards">
        <div>
          <small>{t("Settled matches", "Završene utakmice")}</small>
          <strong>{report.settled}</strong>
        </div>
        <div>
          <small>{t("Exact score", "Točan rezultat")}</small>
          <strong>{pct(report.exactScoreHitRate)}</strong>
        </div>
        <div>
          <small>{t("Outcome (1X2)", "Ishod (1X2)")}</small>
          <strong>{pct(report.outcomeHitRate)}</strong>
        </div>
        <div>
          <small>{t("Double Chance", "Dvoznak")}</small>
          <strong>{pct(report.doubleChanceHitRate)}</strong>
        </div>
        <div>
          <small>BTTS</small>
          <strong>{pct(report.bttsHitRate)}</strong>
        </div>
        <div>
          <small>{t("Over 2.5", "Više 2.5")}</small>
          <strong>{pct(report.over25HitRate)}</strong>
        </div>
        <div>
          <small>RPS 1X2</small>
          <strong>{report.rps1X2.toFixed(4)}</strong>
        </div>
        <div>
          <small>Brier 1X2</small>
          <strong>{report.brierScore1X2.toFixed(4)}</strong>
        </div>
        <div>
          <small>Log-loss 1X2</small>
          <strong>{report.logLoss1X2.toFixed(4)}</strong>
        </div>
      </div>

      <div className="notice" role="status">
        {fitted.active ? (
          <>
            <strong>
              {t("Closed-loop calibration active", "Automatska kalibracija aktivna")}
            </strong>{" "}
            ({fitted.sampleSize} {t("settled", "ocijenjenih")}): T ={" "}
            <strong>{fitted.temperature.toFixed(2)}</strong> · Δrho ={" "}
            <strong>
              {fitted.rhoAdjust >= 0 ? "+" : ""}
              {fitted.rhoAdjust.toFixed(3)}
            </strong>{" "}
            · Log-Loss: {fitted.logLossBefore.toFixed(4)} →{" "}
            <strong>{fitted.logLossAfter.toFixed(4)}</strong> · Brier:{" "}
            {fitted.brierBefore.toFixed(4)} → <strong>{fitted.brierAfter.toFixed(4)}</strong>
          </>
        ) : (
          <>
            <strong>
              {t("Closed-loop calibration warming up", "Samokalibracija prikuplja uzorak")}
            </strong>{" "}
            ({fitted.sampleSize}/15{" "}
            {t(
              "settled matches required before temperature & rho scaling activate safely).",
              "završenih utakmica potrebno prije automatske prilagodbe temperature i rho parametra).",
            )}
          </>
        )}
      </div>

      <p className="notice">
        {t(
          "Realistic ensemble ceilings: 55–60% 1X2, 68–75% Double Chance, 58–64% BTTS & Over 2.5. Lower RPS (< 0.205) and Log-Loss confirm sharper probability calibration.",
          "Realni maksimum ansambla: 55–60% za 1X2, 68–75% za dvoznak, 58–64% za BTTS i Više 2,5. Niži RPS (< 0.205) i Log-Loss potvrđuju bolju kalibraciju.",
        )}
      </p>

      <table className="market-table">
        <caption>{t("Accuracy by confidence level", "Točnost po razini pouzdanosti")}</caption>
        <thead>
          <tr>
            <th>{t("Confidence", "Pouzdanost")}</th>
            <th>{t("Matches", "Utakmice")}</th>
            <th>{t("Average", "Prosjek")}</th>
            <th>{t("1X2 accuracy", "Točnost 1X2")}</th>
          </tr>
        </thead>
        <tbody>
          {report.buckets.map((bucket) => (
            <tr key={bucket.label}>
              <td>{bucket.label}</td>
              <td>{bucket.count}</td>
              <td>{bucket.count ? `${bucket.avgConfidence.toFixed(1)}%` : "—"}</td>
              <td>{bucket.count ? pct(bucket.outcomeAccuracy) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
