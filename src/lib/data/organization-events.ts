import "server-only";

import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { notFound } from "next/navigation";

import { getDb } from "@/db";
import { groups, organizationEvents, organizations, seasons, type OrganizationEvent } from "@/db/schema";
import { requireMembership } from "@/lib/access";
import { isUuid } from "@/lib/access/levels";

import { eventInput } from "./schemas";

/*
 * Organization events: dated activities for the whole organization. See
 * "Organization event" in docs/data-model.md.
 *
 * Every member sees them on the organization page; only admins create, edit
 * and delete them. The seasons of the organization's groups show them too,
 * read-only: there visibility follows access to the season, not membership
 * (a help coach with a share sees them), so the readers for seasons below do
 * no check of their own and are only called after the season's access check.
 */

/** Lists the organization's events by start date. Every member may. */
export async function listOrganizationEvents(organizationId: string): Promise<OrganizationEvent[]> {
  await requireMembership(organizationId);
  return getDb()
    .select()
    .from(organizationEvents)
    .where(eq(organizationEvents.organizationId, organizationId))
    .orderBy(asc(organizationEvents.startDate), asc(organizationEvents.name), asc(organizationEvents.id));
}

/** Creates an event in the organization and returns its id. Admins only. */
export async function createOrganizationEvent(organizationId: string, input: unknown): Promise<string> {
  await requireMembership(organizationId, "admin");
  const values = eventInput.parse(input);
  const [row] = await getDb()
    .insert(organizationEvents)
    .values({ organizationId, ...values })
    .returning({ id: organizationEvents.id });
  return row.id;
}

/** The organization of an event the current user is an admin of; notFound() otherwise. */
async function requireEventAdmin(eventId: unknown): Promise<string> {
  if (typeof eventId !== "string" || !isUuid(eventId)) {
    notFound();
  }
  const [row] = await getDb()
    .select({ organizationId: organizationEvents.organizationId })
    .from(organizationEvents)
    .where(eq(organizationEvents.id, eventId))
    .limit(1);
  if (!row) {
    notFound();
  }
  await requireMembership(row.organizationId, "admin");
  return row.organizationId;
}

/**
 * Updates an organization event: name, type, dates and, when given, its
 * description. Admins of its organization only.
 */
export async function updateOrganizationEvent(eventId: unknown, input: unknown): Promise<void> {
  const organizationId = await requireEventAdmin(eventId);
  const values = eventInput.parse(input);
  await getDb()
    .update(organizationEvents)
    .set(values)
    .where(and(eq(organizationEvents.id, eventId as string), eq(organizationEvents.organizationId, organizationId)));
}

/** Deletes an organization event. Admins of its organization only. */
export async function deleteOrganizationEvent(eventId: unknown): Promise<void> {
  const organizationId = await requireEventAdmin(eventId);
  await getDb()
    .delete(organizationEvents)
    .where(and(eq(organizationEvents.id, eventId as string), eq(organizationEvents.organizationId, organizationId)));
}

// --- For the seasons of the organization's groups ------------------------------

/** An organization event with its organization's name, as a season shows it. */
export type OrganizationEventRow = OrganizationEvent & { organizationName: string };

/**
 * The events of the organization of the season's group that have a day in
 * the season's (effective) weeks, or with `range` from `range.start` to
 * `range.end` (inclusive), by start date. None for a personal group. No
 * access check: call it only after checking the user may open the season.
 */
export async function loadOrganizationEventsOfSeason(
  seasonId: string,
  range?: { start: string; end: string },
): Promise<OrganizationEventRow[]> {
  if (!isUuid(seasonId)) {
    return [];
  }
  const overlaps = range
    ? and(lte(organizationEvents.startDate, range.end), gte(organizationEvents.endDate, range.start))
    : and(
        lte(organizationEvents.startDate, sql`${seasons.lastWeek} + 6`),
        gte(organizationEvents.endDate, seasons.firstWeek),
      );
  const rows = await getDb()
    .select({ event: organizationEvents, organizationName: organizations.name })
    .from(seasons)
    .innerJoin(groups, eq(groups.id, seasons.groupId))
    .innerJoin(organizations, eq(organizations.id, groups.organizationId))
    .innerJoin(organizationEvents, eq(organizationEvents.organizationId, organizations.id))
    .where(and(eq(seasons.id, seasonId), overlaps))
    .orderBy(asc(organizationEvents.startDate), asc(organizationEvents.name), asc(organizationEvents.id));
  return rows.map((r) => ({ ...r.event, organizationName: r.organizationName }));
}

/**
 * The events of the given organizations that have a day from `start` to `end`
 * (inclusive), by start date. No access check: call it only for organizations
 * of groups whose seasons the user may open, after that check.
 */
export async function loadOrganizationEventsBetween(
  organizationIds: readonly string[],
  start: string,
  end: string,
): Promise<OrganizationEventRow[]> {
  const ids = [...new Set(organizationIds)].filter(isUuid);
  if (ids.length === 0) {
    return [];
  }
  const rows = await getDb()
    .select({ event: organizationEvents, organizationName: organizations.name })
    .from(organizationEvents)
    .innerJoin(organizations, eq(organizations.id, organizationEvents.organizationId))
    .where(
      and(
        inArray(organizationEvents.organizationId, ids),
        lte(organizationEvents.startDate, end),
        gte(organizationEvents.endDate, start),
      ),
    )
    .orderBy(asc(organizationEvents.startDate), asc(organizationEvents.name), asc(organizationEvents.id));
  return rows.map((r) => ({ ...r.event, organizationName: r.organizationName }));
}
