import { describe, expect, it } from "vitest";
import {
  fixtureContext,
  mentionedFixtures,
  parseReply,
  systemPrompt,
  zagrebTime,
} from "./aiAssistant";
import { fairHints, loadedMarkets } from "./marketHints";
import { calculatePrediction } from "./calculationEngine";
import type { Fixture } from "./appData";

const fx = (
  id: string,
  home: string,
  away: string,
  kickoff: string,
  odds?: Fixture["odds"],
): Fixture =>
  ({ id, home, away, kickoff, league: "Test liga", odds, oddsSource: "bet365" }) as Fixture;

describe("AI assistant", () => {
  it("states Zagreb time and the user's side in the prompt", () => {
    const prompt = systemPrompt(new Date("2026-12-27T15:47:00Z"));
    expect(prompt).toContain("16:47");
    expect(prompt).toContain("Europe/Zagreb");
    expect(prompt).toContain("ne za kladionice");
  });
  it("converts kick-off to Zagreb summer and winter time", () => {
    expect(zagrebTime("2027-01-10T19:00:00Z")).toContain("20:00");
    expect(zagrebTime("2027-07-10T19:00:00Z")).toContain("21:00");
    expect(zagrebTime("nope")).toBe("nepoznato");
  });
  it("finds matches by team names typed in Croatian, without accents", () => {
    const list = [
      fx("1", "Dinamo Zagreb", "Hajduk Split", "2027-02-01T17:00:00Z"),
      fx("2", "Manchester City", "Arsenal", "2027-02-01T17:00:00Z"),
      fx("3", "Rijeka", "Osijek", "2027-02-01T17:00:00Z"),
    ];
    expect(mentionedFixtures("koji rezultat dinamo hajduk?", list).map((f) => f.id)).toEqual(["1"]);
    expect(mentionedFixtures("Kad igra Arsenal", list).map((f) => f.id)).toEqual(["2"]);
    // "city" alone is too common to pick a club.
    expect(mentionedFixtures("city break u Rimu", list)).toEqual([]);
  });
  it("gives the model real odds, margin and the app's prediction", () => {
    const text = fixtureContext([
      fx("1", "Dinamo Zagreb", "Hajduk Split", "2027-02-01T17:00:00Z", {
        home: 1.9,
        draw: 3.5,
        away: 4.2,
        over25: 1.8,
        under25: 2.0,
      }),
      fx("2", "Rijeka", "Osijek", "2027-02-01T17:00:00Z"),
    ]);
    expect(text).toContain("PODACI IZ APLIKACIJE");
    expect(text).toContain("18:00 po zagrebačkom vremenu");
    expect(text).toContain("Bet365");
    expect(text).toMatch(/marža 1X2 \d+\.\d%/);
    expect(text).toMatch(/prognoza \d+-\d+/);
    expect(text).toContain("kvote još nisu objavljene");
  });
  it("renders bold, headings and bullets as plain parts", () => {
    const blocks = parseReply("## Prognoza\n- **2-1** za domaćina\nzaključak <b>x</b>");
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "bullet", "text"]);
    expect(blocks[1]!.parts[0]).toEqual({ bold: true, text: "2-1" });
    expect(blocks[2]!.parts[0]!.text).toContain("<b>");
  });
});

describe("market hints", () => {
  it("prices every optional market consistently with the prediction", () => {
    const p = calculatePrediction({ home: 2.1, draw: 3.4, away: 3.6, over25: 1.9, under25: 1.95 });
    const h = fairHints(p);
    expect(Object.keys(h)).toHaveLength(10);
    const sum = 1 / Number(h.over25) + 1 / Number(h.under25);
    expect(sum).toBeGreaterThan(0.98);
    expect(sum).toBeLessThan(1.02);
    expect(Number(h.over15)).toBeLessThan(Number(h.over25));
    expect(Number(h.over25)).toBeLessThan(Number(h.over35));
  });
  it("counts loaded bookmaker markets", () => {
    expect(loadedMarkets({ home: 2, draw: 3, away: 4, bttsYes: 1.8, bttsNo: 2 })).toBe(2);
    expect(loadedMarkets(null)).toBe(0);
  });
});
