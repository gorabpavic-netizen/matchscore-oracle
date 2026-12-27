import { useMemo } from "react";
import { CircleHelp } from "lucide-react";
import { type Odds } from "@/lib/calculationEngine";
import { validateMarketOdds } from "@/lib/marketValidation";

export function MarketValidationBanner({
  odds,
  lang,
}: {
  odds: Odds;
  lang: "en" | "hr";
}) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);
  const check = useMemo(() => validateMarketOdds(odds), [odds]);

  if (!check.valid || check.issues.length === 0) return null;

  return (
    <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
      <p className="warning-note">
        <CircleHelp size={14} />
        {t(
          `Bookmaker margin: ${check.marginPercent.toFixed(1)}% (sum ${(check.overround * 100).toFixed(1)}%)`,
          `Marža kladionice: ${check.marginPercent.toFixed(1)}% (zbroj ${(check.overround * 100).toFixed(1)}%)`,
        )}
      </p>
      {check.issues.map((issue) => (
        <p className="warning-note" key={`${issue.code}-${issue.en}`}>
          <CircleHelp size={14} />
          {lang === "hr" ? issue.hr : issue.en}
        </p>
      ))}
    </div>
  );
}

