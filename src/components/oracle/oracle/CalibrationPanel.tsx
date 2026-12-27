import { useMemo } from "react";
import { type Entry } from "@/lib/appData";
import { evaluateCalibration } from "@/lib/calibration";

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

export function CalibrationPanel({
  entries,
  lang,
}: {
  entries: Entry[];
  lang: "en" | "hr";
}) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const report = useMemo(() => evaluateCalibration(entries), [entries]);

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
          <small>BTTS</small>
          <strong>{pct(report.bttsHitRate)}</strong>
        </div>
        <div>
          <small>{t("Over 2.5", "Više 2.5")}</small>
          <strong>{pct(report.over25HitRate)}</strong>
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

      <table className="market-table">
        <caption>
          {t(
            "Accuracy by confidence level",
            "Točnost po razini pouzdanosti",
          )}
        </caption>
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

