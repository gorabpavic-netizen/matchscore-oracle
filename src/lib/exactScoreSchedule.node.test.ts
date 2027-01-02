import assert from "node:assert/strict";
import test from "node:test";
import type { Fixture } from "./appData";
import {
  addDaysToKey,
  filterExactScoreFixtures,
  formatDayTabLabel,
  getUniqueLeagues,
  groupFixturesByDay,
  localDayKey,
} from "./exactScoreSchedule";

function makeFixture(id: number, dayOffset: number, league: string, hour = 15): Fixture {
  const day = addDaysToKey("2026-12-30", dayOffset);
  const hh = String(hour).padStart(2, "0");
  return {
    id: `espn-${id}`,
    home: `Home ${id}`,
    away: `Away ${id}`,
    league,
    kickoff: `${day}T${hh}:00:00Z`,
    status: "NS",
    odds: { home: 2.1, draw: 3.3, away: 3.4, over25: 1.9, under25: 1.9 },
  };
}

test("groupFixturesByDay keeps all 7 days of matches with no 14-match cap", () => {
  const fixtures: Fixture[] = [];
  for (let d = 0; d < 7; d++) {
    for (let i = 0; i < 4; i++) {
      fixtures.push(makeFixture(d * 10 + i, d, d % 2 === 0 ? "Premier League" : "La Liga", 12 + i));
    }
  }
  const groups = groupFixturesByDay(fixtures, "UTC");
  assert.equal(groups.length, 7);
  const total = groups.reduce((acc, g) => acc + g.fixtures.length, 0);
  assert.equal(total, 28);
  assert.equal(groups[0]?.dayKey, "2026-12-30");
  assert.equal(groups[6]?.dayKey, "2027-01-05");
});

test("filterExactScoreFixtures filters by day, league, and search without truncating", () => {
  const fixtures = Array.from({ length: 30 }, (_, idx) =>
    makeFixture(idx + 1, idx % 7, idx % 3 === 0 ? "Serie A" : "Premier League"),
  );
  const all = filterExactScoreFixtures(fixtures, {
    selectedDay: "all",
    league: "all",
    search: "",
    timeZone: "UTC",
  });
  assert.equal(all.length, 30);

  const day3 = addDaysToKey("2026-12-30", 3);
  const onlyDay3 = filterExactScoreFixtures(fixtures, {
    selectedDay: day3,
    league: "all",
    search: "",
    timeZone: "UTC",
  });
  assert.ok(onlyDay3.length > 0);
  assert.ok(onlyDay3.every((f) => localDayKey(f.kickoff, "UTC") === day3));

  const serieA = filterExactScoreFixtures(fixtures, {
    selectedDay: "all",
    league: "Serie A",
    search: "",
    timeZone: "UTC",
  });
  assert.equal(serieA.length, 10);

  const searched = filterExactScoreFixtures(fixtures, {
    selectedDay: "all",
    league: "all",
    search: "Home 25",
    timeZone: "UTC",
  });
  assert.equal(searched.length, 1);
  assert.equal(searched[0]?.id, "espn-25");
});

test("formatDayTabLabel handles Croatian and English labels across month/year rollover", () => {
  assert.equal(formatDayTabLabel("2026-12-30", "2026-12-30", "hr"), "Danas");
  assert.equal(formatDayTabLabel("2026-12-31", "2026-12-30", "hr"), "Sutra");
  assert.equal(formatDayTabLabel("2026-12-30", "2026-12-30", "en"), "Today");
  assert.equal(formatDayTabLabel("2026-12-31", "2026-12-30", "en"), "Tomorrow");
  assert.match(formatDayTabLabel("2027-01-01", "2026-12-30", "hr"), /01\.01\.$/);
  assert.deepEqual(getUniqueLeagues([makeFixture(1, 0, "Serie A"), makeFixture(2, 1, "La Liga")]), [
    "La Liga",
    "Serie A",
  ]);
});
