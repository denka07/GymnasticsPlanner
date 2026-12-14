import { describe, expect, it } from "vitest";

import {
  copySections,
  defaultCopySource,
  minutesApart,
  otherSeasonWindow,
  plansFromOtherHall,
  type CopySource,
  type CopyTarget,
} from "./copy-sources";

const HALL = "c-salen";
const OTHER_HALL = "ab-hallen";

function source(id: string, values: Partial<CopySource> = {}): CopySource {
  return {
    id,
    seasonId: "own",
    groupName: "Trupp 5",
    seasonName: "2026 HT",
    date: "2026-09-07",
    startTime: "17:00:00",
    endTime: "18:30:00",
    location: null,
    hallId: HALL,
    partCount: 3,
    planCount: 0,
    ...values,
  };
}

/** Monday of week 37, 18:30–20:00 in C-salen. */
const target: CopyTarget = {
  sessionId: "target",
  seasonId: "own",
  date: "2026-09-07",
  startTime: "18:30:00",
  endTime: "20:00:00",
  hallId: HALL,
};

describe("otherSeasonWindow", () => {
  it("covers four weeks before the week to the Sunday four weeks after", () => {
    expect(otherSeasonWindow("2026-09-07")).toEqual({ from: "2026-08-10", to: "2026-10-11" });
  });
});

describe("minutesApart", () => {
  it("is 0 for sessions that follow each other or overlap", () => {
    expect(minutesApart(target, source("a"))).toBe(0);
    expect(minutesApart(target, source("a", { startTime: "19:00", endTime: "21:00" }))).toBe(0);
  });

  it("counts the minutes between them, before or after", () => {
    expect(minutesApart(target, source("a", { startTime: "15:00", endTime: "16:00" }))).toBe(150);
    expect(minutesApart(target, source("a", { startTime: "20:30", endTime: null }))).toBe(30);
  });

  it("is Infinity when a start time is missing", () => {
    expect(minutesApart(target, source("a", { startTime: null }))).toBe(Infinity);
    expect(minutesApart({ ...target, startTime: null }, source("a"))).toBe(Infinity);
  });
});

describe("copySections", () => {
  it("puts sessions in the same hall that day first, nearest in time first", () => {
    const sources = [
      source("late", { seasonId: "other", startTime: "20:30", endTime: "21:30" }),
      source("early", { seasonId: "other", startTime: "15:00", endTime: "16:00" }),
      source("right-before", { seasonId: "other" }),
      source("no-time", { seasonId: "other", startTime: null, endTime: null }),
    ];
    expect(copySections(target, sources).sameHall.map((s) => s.id)).toEqual([
      "right-before",
      "late",
      "early",
      "no-time",
    ]);
  });

  it("keeps the rest of the season apart from other seasons, in the order given", () => {
    const sources = [
      source("season-new", { date: "2026-09-02" }),
      source("other-hall", { hallId: OTHER_HALL }),
      source("elsewhere", { seasonId: "other", date: "2026-09-01" }),
      source("season-old", { date: "2026-08-31" }),
    ];
    expect(copySections(target, sources)).toEqual({
      sameHall: [],
      season: [sources[0], sources[1], sources[3]],
      others: [sources[2]],
    });
  });

  it("leaves out the target, and has no same-hall section without a hall", () => {
    const sources = [source("target"), source("same-day")];
    expect(copySections(target, sources).sameHall.map((s) => s.id)).toEqual(["same-day"]);
    expect(copySections({ ...target, hallId: null }, sources).sameHall).toEqual([]);
  });

  it("keeps a placeholder target's sources, since it has no id", () => {
    const sources = [source("a")];
    expect(copySections({ ...target, sessionId: null }, sources).sameHall).toEqual(sources);
  });
});

describe("defaultCopySource", () => {
  const weekBefore = source("week-before", { date: "2026-08-31" });
  const newest = source("newest", { date: "2026-09-02" });
  const elsewhere = source("elsewhere", { seasonId: "other", date: "2026-08-31", hallId: null });

  it("chooses the nearest session in the same hall that day", () => {
    const sections = copySections(target, [newest, weekBefore, source("neighbour", { seasonId: "other" })]);
    expect(defaultCopySource(target, sections)?.id).toBe("neighbour");
  });

  it("else the same weekday one week earlier in the season", () => {
    expect(defaultCopySource(target, copySections(target, [newest, weekBefore]))?.id).toBe("week-before");
  });

  it("else the newest in the season, then the newest elsewhere", () => {
    expect(defaultCopySource(target, copySections(target, [elsewhere, newest]))?.id).toBe("newest");
    expect(defaultCopySource(target, copySections(target, [elsewhere]))?.id).toBe("elsewhere");
    expect(defaultCopySource(target, copySections(target, []))).toBeNull();
  });
});

describe("plansFromOtherHall", () => {
  it("is true only when the source has drawings made for another hall", () => {
    expect(plansFromOtherHall(target, { hallId: OTHER_HALL, planCount: 1 })).toBe(true);
    expect(plansFromOtherHall(target, { hallId: null, planCount: 1 })).toBe(true);
    expect(plansFromOtherHall({ hallId: null }, { hallId: HALL, planCount: 2 })).toBe(true);
    expect(plansFromOtherHall(target, { hallId: HALL, planCount: 1 })).toBe(false);
    expect(plansFromOtherHall(target, { hallId: OTHER_HALL, planCount: 0 })).toBe(false);
  });
});
