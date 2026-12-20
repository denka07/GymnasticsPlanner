import { describe, expect, it } from "vitest";

import {
  compareShownEvents,
  mergeEvents,
  organizationEventsForWeek,
  overlapsDates,
  overlapsWeeks,
  weeksDateRange,
  type LinkableSeason,
  type ShownEvent,
} from "./organization-events";

const volt = { id: "org-volt", name: "Volt" };

function event(id: string, name: string, startDate: string, endDate = startDate) {
  return { id, name, type: "competition" as const, startDate, endDate, description: null };
}

describe("weeksDateRange", () => {
  it("runs from the first Monday to the last week's Sunday", () => {
    expect(weeksDateRange("2026-08-17", "2026-12-07")).toEqual({ start: "2026-08-17", end: "2026-12-13" });
  });
});

describe("overlapsDates and overlapsWeeks", () => {
  it("counts the first and last day", () => {
    expect(overlapsDates(event("a", "A", "2026-08-10", "2026-08-17"), "2026-08-17", "2026-08-23")).toBe(true);
    expect(overlapsDates(event("a", "A", "2026-08-23", "2026-08-30"), "2026-08-17", "2026-08-23")).toBe(true);
  });

  it("is false for events entirely before or after", () => {
    expect(overlapsDates(event("a", "A", "2026-08-10", "2026-08-16"), "2026-08-17", "2026-08-23")).toBe(false);
    expect(overlapsDates(event("a", "A", "2026-08-24"), "2026-08-17", "2026-08-23")).toBe(false);
  });

  it("includes the Sunday of a season's last week", () => {
    // Weeks 34–50 of 2026 end on Sunday 2026-12-13.
    expect(overlapsWeeks(event("a", "A", "2026-12-13"), "2026-08-17", "2026-12-07")).toBe(true);
    expect(overlapsWeeks(event("a", "A", "2026-12-14"), "2026-08-17", "2026-12-07")).toBe(false);
    expect(overlapsWeeks(event("a", "A", "2026-08-16"), "2026-08-17", "2026-12-07")).toBe(false);
  });

  it("counts an event that covers the whole season", () => {
    expect(overlapsWeeks(event("a", "A", "2026-01-01", "2027-01-01"), "2026-08-17", "2026-12-07")).toBe(true);
  });
});

describe("mergeEvents", () => {
  it("sorts own and organization events together by start date, then name", () => {
    const shown = mergeEvents(
      [event("s1", "Nordfemman", "2026-10-10"), event("s2", "Falun", "2026-09-05")],
      [event("o1", "Klubbläger", "2026-09-20", "2026-09-22"), event("o2", "Avslutning", "2026-10-10")],
      volt,
    );
    expect(shown.map((e) => [e.id, e.organization?.name ?? null])).toEqual([
      ["s2", null],
      ["o1", "Volt"],
      ["o2", "Volt"],
      ["s1", null],
    ]);
  });

  it("puts the season's own event first at the same start and name", () => {
    const shown = mergeEvents([event("z", "Falun", "2026-09-05")], [event("a", "Falun", "2026-09-05")], volt);
    expect(shown.map((e) => e.id)).toEqual(["z", "a"]);
  });

  it("compares names the Swedish way", () => {
    const shown = mergeEvents([event("1", "Öppet hus", "2026-09-05")], [event("2", "Zonläger", "2026-09-05")], volt);
    expect(shown.map((e) => e.name)).toEqual(["Zonläger", "Öppet hus"]);
  });

  it("leaves out organization events when the group has no organization", () => {
    const shown = mergeEvents([event("s", "Falun", "2026-09-05")], [event("o", "Läger", "2026-09-05")], null);
    expect(shown.map((e) => e.id)).toEqual(["s"]);
  });

  it("keeps the description", () => {
    const [shown] = mergeEvents([], [{ ...event("o", "Läger", "2026-09-05"), description: "Samling 9.00" }], volt);
    expect(shown).toEqual<ShownEvent>({
      id: "o",
      name: "Läger",
      type: "competition",
      startDate: "2026-09-05",
      endDate: "2026-09-05",
      description: "Samling 9.00",
      organization: volt,
    });
  });
});

describe("compareShownEvents", () => {
  it("orders by id last, whatever the input order", () => {
    const a = { ...event("a", "Läger", "2026-09-05"), organization: volt };
    const b = { ...event("b", "Läger", "2026-09-05"), organization: volt };
    expect([b, a].sort(compareShownEvents).map((e) => e.id)).toEqual(["a", "b"]);
  });
});

describe("organizationEventsForWeek", () => {
  // Week 38 of 2026: Monday 2026-09-14 to Sunday 2026-09-20.
  const monday = "2026-09-14";
  const season = (over: Partial<LinkableSeason>): LinkableSeason => ({
    seasonId: "season",
    groupId: "group",
    groupName: "Trupp",
    organizationId: volt.id,
    firstWeek: "2026-08-17",
    lastWeek: "2026-12-07",
    ...over,
  });
  const orgEvent = (id: string, startDate: string, endDate = startDate, organizationId = volt.id) => ({
    id,
    startDate,
    endDate,
    organizationId,
  });

  it("shows an event once, linked to the first group by name", () => {
    const placed = organizationEventsForWeek(
      monday,
      [orgEvent("e", "2026-09-19", "2026-09-21")],
      [
        season({ seasonId: "s5", groupId: "g5", groupName: "Trupp 5" }),
        season({ seasonId: "s2", groupId: "g2", groupName: "Trupp 2" }),
      ],
    );
    expect(placed.map((p) => [p.event.id, p.season.seasonId])).toEqual([["e", "s2"]]);
  });

  it("leaves out events outside the week", () => {
    const placed = organizationEventsForWeek(
      monday,
      [orgEvent("before", "2026-09-13"), orgEvent("after", "2026-09-21")],
      [season({})],
    );
    expect(placed).toEqual([]);
  });

  it("needs an open season of the same organization", () => {
    const placed = organizationEventsForWeek(
      monday,
      [orgEvent("other", "2026-09-15", "2026-09-15", "org-other")],
      [season({}), season({ seasonId: "personal", organizationId: null })],
    );
    expect(placed).toEqual([]);
  });

  it("needs a season whose weeks include the week, so the link opens", () => {
    const placed = organizationEventsForWeek(
      monday,
      [orgEvent("e", "2026-09-15")],
      [
        season({ seasonId: "ended", firstWeek: "2026-08-17", lastWeek: "2026-09-07" }),
        season({ seasonId: "later", firstWeek: "2026-09-21", lastWeek: "2026-12-07" }),
      ],
    );
    expect(placed).toEqual([]);
    const withOne = organizationEventsForWeek(
      monday,
      [orgEvent("e", "2026-09-15")],
      [season({ seasonId: "ended", lastWeek: "2026-09-07", groupName: "A" }), season({ seasonId: "on", groupName: "B" })],
    );
    expect(withOne.map((p) => p.season.seasonId)).toEqual(["on"]);
  });
});
