import { describe, expect, it } from "vitest";

import {
  checkGroupChoices,
  latestSeason,
  overlapWeeks,
  sameWeeks,
  suggestSeason,
  weeksAfterChange,
  type CandidateSeason,
} from "./organization-seasons";
import { addWeeks } from "./weeks";

// Monday of ISO week 34 of 2026.
const W34 = "2026-08-17";
const w = (n: number) => addWeeks(W34, n - 34);
const range = (first: number, last: number) => ({ firstWeek: w(first), lastWeek: w(last) });

describe("overlapWeeks", () => {
  it("counts the weeks two ranges share", () => {
    expect(overlapWeeks(range(34, 50), range(34, 50))).toBe(17);
    expect(overlapWeeks(range(34, 50), range(45, 60))).toBe(6);
    expect(overlapWeeks(range(45, 60), range(34, 50))).toBe(6);
    expect(overlapWeeks(range(34, 50), range(40, 41))).toBe(2);
  });

  it("is 0 for ranges that do not meet", () => {
    expect(overlapWeeks(range(34, 40), range(41, 50))).toBe(0);
  });

  it("counts a shared end week", () => {
    expect(overlapWeeks(range(34, 40), range(40, 50))).toBe(1);
  });
});

describe("sameWeeks", () => {
  it("is true only for the same first and last week", () => {
    expect(sameWeeks(range(34, 50), range(34, 50))).toBe(true);
    expect(sameWeeks(range(34, 51), range(34, 50))).toBe(false);
    expect(sameWeeks(range(33, 50), range(34, 50))).toBe(false);
  });
});

describe("suggestSeason", () => {
  const organizationSeason = { name: "2026 HT", ...range(34, 50) };
  const season = (id: string, name: string, first: number, last: number, linked: string | null = null): CandidateSeason => ({
    id,
    name,
    ...range(first, last),
    organizationSeasonId: linked,
  });

  it("suggests the unlinked season that overlaps most", () => {
    expect(
      suggestSeason(organizationSeason, [
        season("a", "Vår", 20, 36),
        season("b", "Höst", 35, 52),
        season("c", "Sommar", 26, 33),
      ]),
    ).toBe("b");
  });

  it("skips seasons that are already linked", () => {
    expect(
      suggestSeason(organizationSeason, [season("a", "2026 HT", 34, 50, "other"), season("b", "Höst", 40, 44)]),
    ).toBe("b");
  });

  it("breaks a tie with the matching name, regardless of case and spaces", () => {
    expect(
      suggestSeason(organizationSeason, [season("a", "Höst", 34, 50), season("b", " 2026 ht ", 34, 50)]),
    ).toBe("b");
  });

  it("breaks a remaining tie with the later season", () => {
    expect(
      suggestSeason(organizationSeason, [season("a", "A", 30, 40), season("b", "B", 44, 54)]),
    ).toBe("b");
  });

  it("suggests nothing when no unlinked season overlaps", () => {
    expect(suggestSeason(organizationSeason, [])).toBeNull();
    expect(suggestSeason(organizationSeason, [season("a", "2026 HT", 10, 30)])).toBeNull();
    expect(suggestSeason(organizationSeason, [season("a", "2026 HT", 34, 50, "other")])).toBeNull();
  });
});

describe("weeksAfterChange", () => {
  const before = range(34, 50);

  it("follows when there is no data", () => {
    expect(weeksAfterChange(before, range(36, 48), [])).toEqual({ inherits: true });
  });

  it("follows when all data lies within the new weeks", () => {
    expect(weeksAfterChange(before, range(36, 48), [range(36, 36), range(40, 42), range(48, 48)])).toEqual({
      inherits: true,
    });
  });

  it("follows when the weeks only grow", () => {
    expect(weeksAfterChange(before, range(30, 52), [range(34, 34), range(50, 50)])).toEqual({ inherits: true });
  });

  it("gets its own weeks covering the new weeks and data before them", () => {
    expect(weeksAfterChange(before, range(38, 50), [range(35, 35), range(45, 45)])).toEqual({
      inherits: false,
      ...range(35, 50),
    });
  });

  it("gets its own weeks covering data after them", () => {
    expect(weeksAfterChange(before, range(34, 46), [range(49, 49)])).toEqual({
      inherits: false,
      ...range(34, 49),
    });
  });

  it("covers data on both sides at once", () => {
    expect(weeksAfterChange(before, range(40, 44), [range(36, 36), range(48, 48)])).toEqual({
      inherits: false,
      ...range(36, 48),
    });
  });

  it("covers the visible part of an event that spans the new boundary", () => {
    expect(weeksAfterChange(before, range(34, 46), [range(45, 48)])).toEqual({
      inherits: false,
      ...range(34, 48),
    });
  });

  it("covers an event only as far as it was shown before", () => {
    expect(weeksAfterChange(before, range(34, 46), [range(48, 55)])).toEqual({
      inherits: false,
      ...range(34, 50),
    });
  });

  it("ignores data that was outside the old weeks too", () => {
    expect(weeksAfterChange(before, range(36, 48), [range(20, 30), range(52, 52)])).toEqual({ inherits: true });
  });

  it("handles new weeks entirely after the old ones", () => {
    expect(weeksAfterChange(before, range(60, 70), [range(40, 40)])).toEqual({
      inherits: false,
      ...range(40, 70),
    });
    expect(weeksAfterChange(before, range(60, 70), [])).toEqual({ inherits: true });
  });
});

describe("checkGroupChoices", () => {
  const groups = [
    {
      id: "g1",
      linkedSeasonId: null,
      seasons: [
        { id: "s1", organizationSeasonId: null },
        { id: "s2", organizationSeasonId: "other" },
      ],
    },
    { id: "g2", linkedSeasonId: null, seasons: [] },
    { id: "g3", linkedSeasonId: "s3", seasons: [{ id: "s3", organizationSeasonId: "this" }] },
  ];

  it("accepts linking, creating and skipping", () => {
    expect(
      checkGroupChoices(groups, [
        { groupId: "g1", action: "link", seasonId: "s1" },
        { groupId: "g2", action: "create" },
      ]),
    ).toBeNull();
    expect(checkGroupChoices(groups, [])).toBeNull();
  });

  it("refuses a group that is not in the organization, or chosen twice", () => {
    expect(checkGroupChoices(groups, [{ groupId: "gx", action: "create" }])).toBe("organizationSeasonChanged");
    expect(
      checkGroupChoices(groups, [
        { groupId: "g2", action: "create" },
        { groupId: "g2", action: "create" },
      ]),
    ).toBe("organizationSeasonChanged");
  });

  it("refuses a group that is already linked", () => {
    expect(checkGroupChoices(groups, [{ groupId: "g3", action: "create" }])).toBe("alreadyLinked");
  });

  it("refuses a season of another group or one already linked", () => {
    expect(checkGroupChoices(groups, [{ groupId: "g2", action: "link", seasonId: "s1" }])).toBe(
      "organizationSeasonChanged",
    );
    expect(checkGroupChoices(groups, [{ groupId: "g1", action: "link", seasonId: "s2" }])).toBe("alreadyLinked");
  });
});

describe("latestSeason", () => {
  it("picks the season whose weeks start last, then the one created last", () => {
    const a = { id: "a", firstWeek: w(2), createdAt: new Date("2026-01-01") };
    const b = { id: "b", firstWeek: w(34), createdAt: new Date("2025-01-01") };
    const c = { id: "c", firstWeek: w(34), createdAt: new Date("2025-06-01") };
    expect(latestSeason([a, b, c])?.id).toBe("c");
    expect(latestSeason([c, b, a])?.id).toBe("c");
    expect(latestSeason([a])?.id).toBe("a");
  });

  it("is null for a group without seasons", () => {
    expect(latestSeason([])).toBeNull();
  });
});
