import { describe, expect, it } from "vitest";
import {
  buildSophiaModelCandidates,
  isGeminiTextChatModel,
  normalizeGeminiChatContents,
  pickDiscoveredGeminiChatModels,
} from "./geminiModels";
import {
  analyzeTotalixMatch,
  evaluateTotalixPostMatch,
  fitTotalixLambdasFromOdds,
  parseTotalixRecordStrength,
} from "./totalixEngine";

describe("totalixEngine", () => {
  it("Totalix 3-way split sums to 1.0 and recommends strongest outcome", () => {
    const pred = analyzeTotalixMatch({
      lambdaHomeGoals: 2.05,
      lambdaAwayGoals: 0.9,
      lambdaHomeCorners: 6.1,
      lambdaAwayCorners: 3.8,
      tempoMultiplier: 1.0,
      dcRho: -0.06,
      dispersionR: 15,
      monteCarloTrials: 5000,
    });
    const sum = pred.threeWay.homeWin + pred.threeWay.draw + pred.threeWay.awayWin;
    expect(Math.abs(sum - 1)).toBeLessThan(0.002);
    expect(pred.threeWay.recommended).toBe("1");
    expect(pred.threeWay.homeWin).toBeGreaterThan(0.55);
    expect(pred.scoreGrid.length).toBe(6);
    expect(pred.scoreGrid[0]!.length).toBe(6);
  });

  it("Goal flow monotonic ordering holds (O1.5 >= O2.5 >= O3.5) and corners track lambda", () => {
    const pred = analyzeTotalixMatch({
      lambdaHomeGoals: 1.55,
      lambdaAwayGoals: 1.35,
      lambdaHomeCorners: 5.4,
      lambdaAwayCorners: 4.9,
      tempoMultiplier: 1.05,
      dcRho: -0.05,
      dispersionR: 15,
      monteCarloTrials: 4000,
    });
    expect(pred.goalFlow.over15).toBeGreaterThanOrEqual(pred.goalFlow.over25);
    expect(pred.goalFlow.over25).toBeGreaterThanOrEqual(pred.goalFlow.over35);
    expect(pred.cornerVolume.over85).toBeGreaterThanOrEqual(pred.cornerVolume.over95);
    expect(pred.cornerVolume.over95).toBeGreaterThanOrEqual(pred.cornerVolume.over105);
    expect(pred.lambdaTotalCorners).toBeGreaterThan(10);
  });

  it("Monte Carlo seed determinism produces identical top score & probabilities", () => {
    const input = {
      lambdaHomeGoals: 1.4,
      lambdaAwayGoals: 1.1,
      lambdaHomeCorners: 5.2,
      lambdaAwayCorners: 4.4,
      tempoMultiplier: 1.0,
      dcRho: -0.05,
      dispersionR: 15,
      monteCarloTrials: 3000,
    };
    const a = analyzeTotalixMatch(input);
    const b = analyzeTotalixMatch(input);
    expect(a.mostLikelyScore).toEqual(b.mostLikelyScore);
    expect(a.threeWay.homeWin).toBe(b.threeWay.homeWin);
    expect(a.cornerVolume.over95).toBe(b.cornerVolume.over95);
  });

  it("Post-match evaluation checks 1X2, goals, exact score, and corners", () => {
    const pred = analyzeTotalixMatch({
      lambdaHomeGoals: 1.9,
      lambdaAwayGoals: 0.85,
      lambdaHomeCorners: 6.2,
      lambdaAwayCorners: 3.9,
      tempoMultiplier: 1.0,
      dcRho: -0.05,
      dispersionR: 15,
      monteCarloTrials: 3000,
    });
    const review = evaluateTotalixPostMatch({
      prediction: pred,
      actualHome: pred.mostLikelyScore.home,
      actualAway: pred.mostLikelyScore.away,
      actualCornersTotal: 11,
    });
    expect(review.exactScoreHit).toBe(true);
    expect(review.predictedOutcomeHit).toBe(true);
    expect(review.closeGoalDiffHit).toBe(true);
    expect(review.actualCornersTotal).toBe(11);
  });

  it("Sophia Gemini model filter rejects TTS, image, audio, and internal alias models", () => {
    expect(isGeminiTextChatModel("models/gemini-2.5-flash-preview-tts")).toBe(false);
    expect(isGeminiTextChatModel("gemini-2.5-pro-preview-tts")).toBe(false);
    expect(isGeminiTextChatModel("gemini-2.5-flash-image")).toBe(false);
    expect(isGeminiTextChatModel("gemini-2.5-flash-native-audio-preview-09-2025")).toBe(false);
    expect(isGeminiTextChatModel("gemini-2.0-flash-live-001")).toBe(false);
    expect(isGeminiTextChatModel("gemini-embedding-001")).toBe(false);
    expect(isGeminiTextChatModel("gemini-helium")).toBe(false);
    expect(isGeminiTextChatModel("gemini-2.5-flash")).toBe(true);
    expect(isGeminiTextChatModel("gemini-2.5-flash-lite")).toBe(true);

    const candidates = buildSophiaModelCandidates("models/gemini-2.5-flash-preview-tts");
    expect(candidates[0]).toBe("gemini-2.5-flash");
    expect(candidates).not.toContain("gemini-2.5-flash-preview-tts");

    const discovered = pickDiscoveredGeminiChatModels(
      [
        "gemini-2.5-flash-preview-tts",
        "gemini-2.5-flash-image",
        "gemini-2.5-flash-lite",
        "gemini-2.5-flash",
      ],
      [],
    );
    expect(discovered).toEqual(["gemini-2.5-flash", "gemini-2.5-flash-lite"]);
  });

  it("Sophia chat turn normalizer strips leading welcome model turn and merges same-role turns", () => {
    const contents = normalizeGeminiChatContents([
      { role: "assistant", text: "Bok, ja sam Sophia." },
      { role: "user", text: "Zašto je 2:1 najvjerojatniji?" },
      { role: "assistant", text: "Jer domaći xG vodi." },
      { role: "user", text: "A korneri?" },
    ]);
    expect(contents).toHaveLength(3);
    expect(contents[0]?.role).toBe("user");
    expect(contents[1]?.role).toBe("model");
    expect(contents[2]?.role).toBe("user");
  });

  it("Totalix mostLikelyScore aligns with recommended 1X2 outcome across diverse xG profiles and fits O/U 3.5", () => {
    const highScoring = fitTotalixLambdasFromOdds({
      homeProb: 0.48,
      drawProb: 0.25,
      awayProb: 0.27,
      overLine: 3.5,
      overProb: 0.58,
    });
    const lowScoring = fitTotalixLambdasFromOdds({
      homeProb: 0.48,
      drawProb: 0.25,
      awayProb: 0.27,
      overLine: 1.5,
      overProb: 0.62,
    });
    expect(highScoring.lambdaHome + highScoring.lambdaAway).toBeGreaterThan(
      lowScoring.lambdaHome + lowScoring.lambdaAway + 0.6,
    );

    const rec = parseTotalixRecordStrength("12-2-1");
    expect(rec.winPct).toBeGreaterThan(0.78);
    expect(rec.reliability).toBe(1);

    const regimes = [
      { lambdaHomeGoals: 2.35, lambdaAwayGoals: 0.85 },
      { lambdaHomeGoals: 0.9, lambdaAwayGoals: 2.2 },
      { lambdaHomeGoals: 0.85, lambdaAwayGoals: 0.82 },
      { lambdaHomeGoals: 1.65, lambdaAwayGoals: 1.62 },
    ];
    for (const r of regimes) {
      const p = analyzeTotalixMatch({
        ...r,
        lambdaHomeCorners: 5.5,
        lambdaAwayCorners: 4.5,
        tempoMultiplier: 1.0,
        dcRho: -0.055,
        dispersionR: 15,
        monteCarloTrials: 2000,
      });
      expect(p.mostLikelyScore.outcome).toBe(p.threeWay.recommended);
    }
  });
});
