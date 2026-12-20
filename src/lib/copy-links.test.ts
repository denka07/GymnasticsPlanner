import { describe, expect, it } from "vitest";

import { keepsLink, withKeptLinks, withKeptStations } from "./copy-links";
import { MAX_ACTIVITY_LENGTH, type LoadedPart } from "./outline";
import type { DrawnPlanItem } from "./session-plans";

describe("keepsLink", () => {
  it("keeps global items, the copier's own and those of the target group's owner", () => {
    expect(keepsLink({ scope: "global", ownerId: null }, "me", "owner")).toBe(true);
    expect(keepsLink({ scope: "personal", ownerId: "me" }, "me", "owner")).toBe(true);
    expect(keepsLink({ scope: "personal", ownerId: "owner" }, "me", "owner")).toBe(true);
  });

  it("drops another user's personal item", () => {
    expect(keepsLink({ scope: "personal", ownerId: "someone" }, "me", "owner")).toBe(false);
    expect(keepsLink({ scope: "personal", ownerId: "someone" }, "me", "me")).toBe(false);
  });

  it("keeps only global and own items in an organization group without a coach", () => {
    expect(keepsLink({ scope: "global", ownerId: null }, "me", null)).toBe(true);
    expect(keepsLink({ scope: "personal", ownerId: "me" }, "me", null)).toBe(true);
    expect(keepsLink({ scope: "personal", ownerId: "someone" }, "me", null)).toBe(false);
  });
});

const station = { id: "s1", name: "Bakvänd trampett" };
const kept = { id: "e1", name: "Grupperad volt" };
const dropped = { id: "e2", name: "Pikerad volt" };

function part(activities: LoadedPart["activities"]): LoadedPart[] {
  return [{ id: "p1", title: "Trampett", durationMinutes: 30, activities }];
}

describe("withKeptLinks", () => {
  it("leaves activities whose links are all kept as they are", () => {
    const parts = part([{ id: "a1", text: "Volt", station, exercises: [kept] }]);
    expect(withKeptLinks(parts, { stations: new Set(["s1"]), exercises: new Set(["e1"]) })).toEqual(parts);
  });

  it("writes a dropped station and exercises by name before the text", () => {
    const parts = part([{ id: "a1", text: "filma", station, exercises: [kept, dropped] }]);
    expect(withKeptLinks(parts, { stations: new Set(), exercises: new Set(["e1"]) })[0].activities).toEqual([
      { id: "a1", text: "Bakvänd trampett, Pikerad volt: filma", station: null, exercises: [kept] },
    ]);
  });

  it("uses the names alone when there was no text, so the activity keeps something", () => {
    const parts = part([{ id: "a1", text: "", station: null, exercises: [dropped] }]);
    expect(withKeptLinks(parts, { stations: new Set(), exercises: new Set() })[0].activities[0]).toEqual({
      id: "a1",
      text: "Pikerad volt",
      station: null,
      exercises: [],
    });
  });

  it("keeps the text within the activity's length", () => {
    const parts = part([{ id: "a1", text: "x".repeat(MAX_ACTIVITY_LENGTH), station, exercises: [] }]);
    const text = withKeptLinks(parts, { stations: new Set(), exercises: new Set() })[0].activities[0].text;
    expect(text).toHaveLength(MAX_ACTIVITY_LENGTH);
    expect(text.startsWith("Bakvänd trampett: ")).toBe(true);
  });
});

describe("withKeptStations", () => {
  const layout = [
    {
      id: "l1",
      kind: "text" as const,
      text: "Ansats",
      xCm: 0,
      yCm: 0,
      rotation: 0,
      label: null,
    },
  ] as unknown as Extract<DrawnPlanItem["content"], { kind: "station" }>["layout"];
  const placed = (stationId: string | null, adapted = false): DrawnPlanItem => ({
    id: `i-${stationId}`,
    xCm: 100,
    yCm: 200,
    rotation: 0,
    label: null,
    content: { kind: "station", stationId, activityId: "a1", adapted, name: "Bakvänd trampett", layout },
  });

  it("turns a placed station that is not kept into an adapted copy without a station", () => {
    expect(withKeptStations([placed("s2")], new Set(["s1"]))).toEqual([
      { ...placed("s2"), content: { ...placed("s2").content, stationId: null, adapted: true } },
    ]);
  });

  it("leaves kept stations, stationless copies and other items alone", () => {
    const text: DrawnPlanItem = { id: "t", xCm: 0, yCm: 0, rotation: 0, label: null, content: { kind: "text", text: "Hej" } };
    const items = [placed("s1"), placed(null, true), text];
    expect(withKeptStations(items, new Set(["s1"]))).toEqual(items);
  });

  it("also unlinks an adapted copy of a station that is not kept", () => {
    const [item] = withKeptStations([placed("s2", true)], new Set());
    expect(item.content).toMatchObject({ stationId: null, adapted: true, layout });
  });
});
