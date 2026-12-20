/**
 * Which library links a copied session keeps. Pure, so it can be unit-tested.
 *
 * Copying a session must not spread another user's personal stations and
 * exercises to people they were never shared with. A copy therefore keeps a
 * link only to an item the copier could link by hand, or that already
 * belongs in the target's group: a global item, one of the copier's own, or
 * one owned by the owner of the target's group. Every other link is
 * dropped, and nothing the coach chose is lost:
 *
 * - An activity's dropped station and exercises are written, by name, at the
 *   start of its text ("Station, Övning: text").
 * - A placed station that is dropped becomes an adapted copy for that
 *   drawing: it keeps its layout and name but no longer points at the
 *   library station, as when a placed station is deleted.
 */
import { MAX_ACTIVITY_LENGTH, type LoadedPart } from "./outline";
import type { DrawnPlanItem } from "./session-plans";

/** The ids of the linked items that a copy keeps. */
export type KeptLinks = {
  stations: ReadonlySet<string>;
  exercises: ReadonlySet<string>;
};

/** The library item an owner check needs. */
export type LinkOwner = { id: string; scope: "global" | "personal"; ownerId: string | null };

/**
 * True when a copy into a group owned by `groupOwnerId` (for a group in an
 * organization: its coach, null while it has none), made by `userId`, keeps a
 * link to the item.
 */
export function keepsLink(
  item: Omit<LinkOwner, "id">,
  userId: string,
  groupOwnerId: string | null,
): boolean {
  return (
    item.scope === "global" ||
    item.ownerId === userId ||
    (groupOwnerId !== null && item.ownerId === groupOwnerId)
  );
}

/** The parts with the links that are not kept turned into text. */
export function withKeptLinks(parts: readonly LoadedPart[], kept: KeptLinks): LoadedPart[] {
  return parts.map((part) => ({
    ...part,
    activities: part.activities.map((a) => {
      const station = a.station && kept.stations.has(a.station.id) ? a.station : null;
      const exercises = a.exercises.filter((e) => kept.exercises.has(e.id));
      const dropped = [
        ...(a.station && !station ? [a.station.name] : []),
        ...a.exercises.filter((e) => !kept.exercises.has(e.id)).map((e) => e.name),
      ];
      if (dropped.length === 0) {
        return a;
      }
      const names = dropped.join(", ");
      const text = (a.text === "" ? names : `${names}: ${a.text}`).slice(0, MAX_ACTIVITY_LENGTH);
      return { ...a, station, exercises, text };
    }),
  }));
}

/**
 * The plan items with placed stations that are not kept turned into adapted
 * copies without a station. Already adapted copies lose their station too.
 */
export function withKeptStations<T extends DrawnPlanItem>(items: readonly T[], kept: ReadonlySet<string>): T[] {
  return items.map((item) => {
    const c = item.content;
    if (c.kind !== "station" || c.stationId === null || kept.has(c.stationId)) {
      return item;
    }
    return { ...item, content: { ...c, stationId: null, adapted: true } };
  });
}
