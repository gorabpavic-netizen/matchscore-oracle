import { describe, expect, it, vi, afterEach } from "vitest";
import { americanOdds, readEspnFixtures, readEspnOdds } from "./espnData";
import { clearEspnCache, findEspnMatches } from "./espn.server";
import { calculatePrediction } from "./calculationEngine";
const odds = [{ moneyline: { home: { close: { odds: "-150" } }, draw: { close: { odds: "+310" } }, away: { close: { odds: "+400" } } },
 total: { over: { close: { line: "o2.5", odds: "-110" } }, under: { close: { line: "u2.5", odds: "-110" } } } }];
const body = (state = "pre", prices: unknown = odds) => ({ events: [{ id: "123", date: "2026-12-27T14:00Z", competitions: [{ odds: prices,
  status: { type: { state, name: state === "post" ? "STATUS_FINAL" : "STATUS_SCHEDULED", completed: state === "post" } },
  competitors: [{ homeAway: "away", team: { id: "a", displayName: "Away" }, score: "1" }, { homeAway: "home", team: { id: "h", displayName: "Home" }, score: "2" }] }] }] });
const standings = { children: [{ standings: { entries: ["h", "a"].map(id => ({ team: { id }, stats: [
  { name: "gamesPlayed", value: 10 }, { name: "pointsFor", value: 20 }, { name: "pointsAgainst", value: 10 }] })) } }] };
afterEach(() => { vi.unstubAllGlobals(); clearEspnCache(); });
describe("ESPN fixtures and one local suggested score", () => {
  it("converts American odds including draw", () => {
    expect(americanOdds(-150)).toBe(1.67); expect(americanOdds("+310")).toBe(4.1);
    expect(americanOdds(null)).toBeNull(); expect(americanOdds(0)).toBeNull();
    expect(readEspnOdds(odds)).toEqual({ home: 1.67, draw: 4.1, away: 5, over25: 1.91, under25: 1.91 });
  });
  it("does not invent missing draw odds or mislabel a different total", () => {
    expect(readEspnOdds([{ homeTeamOdds: { moneyLine: -150 }, awayTeamOdds: { moneyLine: 150 } }])).toBeNull();
    const other = structuredClone(odds); other[0]!.total.over.close.line = "o3.5";
    expect(readEspnOdds(other)?.over25).toBeUndefined();
  });
  it("uses homeAway instead of response order and namespaces fixture IDs", () => {
    const f = readEspnFixtures(body(), 39)[0]!;
    expect(f.home).toBe("Home"); expect(f.away).toBe("Away"); expect(f.id).toBe("espn-123");
    expect(f.estimated).toBe(false);
    const prediction = calculatePrediction(f.odds!);
    expect(Number.isInteger(prediction.predictedScore.home)).toBe(true);
    expect(Number.isInteger(prediction.predictedScore.away)).toBe(true);
  });
  it("uses real season statistics only when odds are missing", () => {
    const f = readEspnFixtures(body("pre", []), 39, standings)[0]!;
    expect(f.estimated).toBe(true); expect(f.odds?.home).toBeGreaterThan(1);
    expect(readEspnFixtures(body("pre", []), 39)[0]?.odds).toBeNull();
  });
  it("does not generate predictions for live or finished games", () => {
    expect(readEspnFixtures(body("in"), 39, standings)[0]?.odds).toBeNull();
    const f = readEspnFixtures(body("post"), 39, standings)[0]!;
    expect(f.odds).toBeNull(); expect(f.actual).toBe("2-1");
  });
  it("skips malformed events without losing good matches", () => {
    const b = body(); expect(readEspnFixtures({ events: [null, {}, ...b.events] }, 39)).toHaveLength(1);
  });
  it("deduplicates matches and filters by visitor calendar day", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => body() })));
    const r = await findEspnMatches({ leagueId: 39, date: "2026-12-27", days: 1, timezone: "UTC" });
    expect(r.fixtures).toHaveLength(1); expect(r.failed).toBe(0);
    const other = await findEspnMatches({ leagueId: 39, date: "2026-12-28", days: 1, timezone: "UTC" });
    expect(other.fixtures).toHaveLength(0);
  });
  it("returns recoverable failures without fake matches", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const r = await findEspnMatches({ leagueId: 39, date: "2026-12-27", days: 1, timezone: "UTC" });
    expect(r.fixtures).toHaveLength(0); expect(r.failed).toBeGreaterThan(0);
  });
});
