/**
 * Organization events shown beside a season's own events: which of them a
 * season, a week or the start page shows, and the order the two kinds are
 * shown in together. Pure, so it can be unit-tested. Dates are `YYYY-MM-DD`
 * strings; weeks are identified by their Monday. See "Organization event" in
 * docs/data-model.md.
 */
import type { EventType } from "@/db/schema";

import { weekdayDate } from "./weeks";

/** The organization an event belongs to, as the pages that show it need it. */
export type OrganizationRef = { id: string; name: string };

/** The dates of an event. */
export type DatedEvent = { startDate: string; endDate: string };

/**
 * An event as a season shows it: one of its own (`organization` null, edited
 * in the season as before), or one of its group's organization (read-only
 * there, edited only by the organization's admins on the organization page).
 */
export type ShownEvent = DatedEvent & {
  id: string;
  name: string;
  type: EventType;
  description: string | null;
  organization: OrganizationRef | null;
};

/** The first and last day (Monday of the first week, Sunday of the last) of a range of weeks. */
export function weeksDateRange(firstWeek: string, lastWeek: string): { start: string; end: string } {
  return { start: firstWeek, end: weekdayDate(lastWeek, 7) };
}

/** True when the event has at least one day from `start` to `end` (inclusive). */
export function overlapsDates(event: DatedEvent, start: string, end: string): boolean {
  return event.startDate <= end && event.endDate >= start;
}

/** True when the event has at least one day in the weeks `firstWeek` to `lastWeek`. */
export function overlapsWeeks(event: DatedEvent, firstWeek: string, lastWeek: string): boolean {
  const { start, end } = weeksDateRange(firstWeek, lastWeek);
  return overlapsDates(event, start, end);
}

/**
 * Events by start date, then name; at the same start and name the season's
 * own event comes before the organization's, then by id, so the order never
 * depends on how the rows were loaded.
 */
export function compareShownEvents(a: ShownEvent, b: ShownEvent): number {
  if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
  const byName = a.name.localeCompare(b.name, "sv");
  if (byName !== 0) return byName;
  const kind = Number(a.organization !== null) - Number(b.organization !== null);
  if (kind !== 0) return kind;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

type EventRow = DatedEvent & {
  id: string;
  name: string;
  type: EventType;
  description: string | null;
};

/**
 * A season's own events and its organization's events, together in one list
 * (compareShownEvents). `organization` is the season's group's organization;
 * its events are taken as they are, so filter them to the weeks shown first.
 */
export function mergeEvents(
  own: readonly EventRow[],
  organizationEvents: readonly EventRow[],
  organization: OrganizationRef | null,
): ShownEvent[] {
  const shown: ShownEvent[] = own.map((e) => toShown(e, null));
  if (organization) {
    shown.push(...organizationEvents.map((e) => toShown(e, organization)));
  }
  return shown.sort(compareShownEvents);
}

function toShown(e: EventRow, organization: OrganizationRef | null): ShownEvent {
  return {
    id: e.id,
    name: e.name,
    type: e.type,
    startDate: e.startDate,
    endDate: e.endDate,
    description: e.description,
    organization,
  };
}

/** A season the start page may link an organization event to. */
export type LinkableSeason = {
  seasonId: string;
  groupId: string;
  groupName: string;
  organizationId: string | null;
  firstWeek: string;
  lastWeek: string;
};

/**
 * For the start page's week starting `monday`: each organization event that
 * overlaps the week and belongs to the organization of a season the user can
 * open whose weeks include that week, with that season (the first by group
 * name when there are several), whose week page the event links to. An
 * organization event is shown once however many of the user's groups are in
 * the organization. `seasons` are the seasons the user may open.
 */
export function organizationEventsForWeek<E extends DatedEvent & { id: string; organizationId: string }>(
  monday: string,
  events: readonly E[],
  seasons: readonly LinkableSeason[],
): { event: E; season: LinkableSeason }[] {
  const sunday = weekdayDate(monday, 7);
  const inWeek = seasons
    .filter((s) => s.organizationId !== null && s.firstWeek <= monday && monday <= s.lastWeek)
    .sort((a, b) => a.groupName.localeCompare(b.groupName, "sv") || (a.seasonId < b.seasonId ? -1 : 1));
  const placed: { event: E; season: LinkableSeason }[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.id) || !overlapsDates(event, monday, sunday)) {
      continue;
    }
    const season = inWeek.find((s) => s.organizationId === event.organizationId);
    if (season) {
      seen.add(event.id);
      placed.push({ event, season });
    }
  }
  return placed;
}
