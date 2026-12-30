import {
  actualHtFtCode,
  buildHistoryFeatureIndex,
  predictMatchFromIndex,
} from "./poissonHtFt";
import {
  ALL_HTFT_CODES,
  type BacktestResult,
  type BacktestSplitSummary,
  type HtFtCode,
  type HtFtMatchRecord,
} from "./types";

interface EvaluatedCandidate {
  match: HtFtMatchRecord;
  actualCode: HtFtCode;
  topCode: HtFtCode;
  topProb: number;
  baseSkipped: boolean;
}

function emptyByCode(): Record<HtFtCode, { picked: number; hits: number }> {
  return {
    "1/1": { picked: 0, hits: 0 },
    "1/X": { picked: 0, hits: 0 },
    "1/2": { picked: 0, hits: 0 },
    "X/1": { picked: 0, hits: 0 },
    "X/X": { picked: 0, hits: 0 },
    "X/2": { picked: 0, hits: 0 },
    "2/1": { picked: 0, hits: 0 },
    "2/X": { picked: 0, hits: 0 },
    "2/2": { picked: 0, hits: 0 },
  };
}

function evaluateSplit(
  label: string,
  candidates: EvaluatedCandidate[],
  threshold: number,
): BacktestSplitSummary {
  const byCode = emptyByCode();
  let pickedCount = 0;
  let hitsCount = 0;
  let skippedCount = 0;

  for (const c of candidates) {
    if (c.baseSkipped || c.topProb < threshold) {
      skippedCount += 1;
      continue;
    }
    pickedCount += 1;
    byCode[c.topCode].picked += 1;
    if (c.topCode === c.actualCode) {
      hitsCount += 1;
      byCode[c.topCode].hits += 1;
    }
  }

  return {
    label,
    totalEvaluated: candidates.length,
    skippedCount,
    pickedCount,
    hitsCount,
    accuracyPct:
      pickedCount > 0 ? Math.round((hitsCount / pickedCount) * 1000) / 10 : 0,
    selectedThreshold: threshold,
    byCode,
  };
}

/**
 * Chronological walk-forward backtest:
 * For each finished match i in chronological order, only matches strictly prior
 * (kickoffIso < match_i.kickoffIso) are visible when building the Poisson 1H/2H model.
 * Threshold is tuned strictly on Split A and then measured out-of-sample on Split B.
 */
export function runChronologicalBacktest(
  allMatches: HtFtMatchRecord[],
): BacktestResult {
  const sorted = [...allMatches].sort((a, b) => {
    const t = a.kickoffIso.localeCompare(b.kickoffIso);
    return t !== 0 ? t : a.eventId.localeCompare(b.eventId);
  });

  const finishedKnown = sorted.filter(
    (m) =>
      m.statusKind === "finished" && m.htKnown && actualHtFtCode(m) !== null,
  );

  // Use sliding/grouped timestamps to avoid rebuilding the entire index from scratch per match
  // when multiple matches share the same kickoff timestamp.
  const candidates: EvaluatedCandidate[] = [];
  let cachedTimestamp = "";
  let cachedIndex: ReturnType<typeof buildHistoryFeatureIndex> | null = null;
  let prefixEnd = 0;

  for (const m of finishedKnown) {
    while (prefixEnd < sorted.length) {
      const next = sorted[prefixEnd];
      if (!next || next.kickoffIso >= m.kickoffIso) break;
      prefixEnd++;
    }
    if (m.kickoffIso !== cachedTimestamp || !cachedIndex) {
      cachedTimestamp = m.kickoffIso;
      cachedIndex = buildHistoryFeatureIndex(
        sorted.slice(0, prefixEnd),
        m.kickoffIso,
      );
    }

    // Evaluate with threshold = 0 so we capture the raw topCode and topProb, plus baseSkipped (< 8 games)
    const pred = predictMatchFromIndex(m, cachedIndex, 0);
    const ranked = [...ALL_HTFT_CODES]
      .map((code) => ({ code, prob: pred.probabilities[code] }))
      .sort((a, b) => b.prob - a.prob);
    const top = ranked[0]!;
    const actualCode = actualHtFtCode(m)!;

    candidates.push({
      match: m,
      actualCode,
      topCode: top.code,
      topProb: top.prob,
      baseSkipped:
        pred.sampleInfo.homeMatchesUsed < pred.sampleInfo.minRequiredMatches ||
        pred.sampleInfo.awayMatchesUsed < pred.sampleInfo.minRequiredMatches,
    });
  }

  const eligiblePool = candidates.filter((c) => !c.baseSkipped);
  const splitPoint = Math.floor(candidates.length / 2);
  const splitACandidates = candidates.slice(0, splitPoint);
  const splitBCandidates = candidates.slice(splitPoint);

  const thresholdGrid = [0.16, 0.18, 0.2, 0.22, 0.24, 0.26, 0.28, 0.3, 0.34];
  const minRequiredPicksA = Math.max(
    8,
    Math.floor(splitACandidates.filter((c) => !c.baseSkipped).length * 0.15),
  );

  let bestThreshold = 0.18;
  let bestScore = -1;

  for (const th of thresholdGrid) {
    const s = evaluateSplit("Split A", splitACandidates, th);
    if (
      s.pickedCount < minRequiredPicksA &&
      splitACandidates.filter((c) => !c.baseSkipped).length >= 12
    ) {
      continue;
    }
    if (s.pickedCount === 0) continue;
    // Maximize out-of-threshold accuracy with mild support preference
    const score = s.accuracyPct + Math.min(s.pickedCount, 100) * 0.02;
    if (score > bestScore) {
      bestScore = score;
      bestThreshold = th;
    }
  }

  const splitA = evaluateSplit(
    "Split A (kalibracija)",
    splitACandidates,
    bestThreshold,
  );
  const splitB = evaluateSplit(
    "Split B (validacija)",
    splitBCandidates,
    bestThreshold,
  );
  const overall = evaluateSplit("Ukupno", candidates, bestThreshold);

  const firstDate = finishedKnown[0]?.dateZagreb ?? "";
  const lastDate = finishedKnown[finishedKnown.length - 1]?.dateZagreb ?? "";

  return {
    fromDate: firstDate,
    toDate: lastDate,
    totalMatchesInDb: allMatches.length,
    eligibleFinishedMatches: eligiblePool.length,
    calibratedThreshold: bestThreshold,
    splitA,
    splitB,
    overall,
    generatedAtIso: new Date().toISOString(),
  };
}
