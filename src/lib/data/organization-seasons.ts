import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, notInArray, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { notFound } from "next/navigation";

import { getDb } from "@/db";
import {
  disciplines,
  events,
  focusAllocations,
  focusItems,
  groups,
  organizations,
  organizationSeasons,
  seasons,
  seasonWeeks,
  sessions,
  users,
  type OrganizationSeason,
} from "@/db/schema";
import {
  getAccessibleGroups,
  getMembership,
  requireMembership,
  requireSeasonAccess,
  requireSeasonOwner,
} from "@/lib/access";
import { isUuid, seasonAccessIn } from "@/lib/access/levels";
import { planSeasonCopy } from "@/lib/copy-season";
import {
  checkGroupChoices,
  latestSeason,
  sameWeeks,
  suggestSeason,
  weeksAfterChange,
  type DataSpan,
  type GroupChoice,
  type GroupToAdd,
} from "@/lib/organization-seasons";

import { copyRowStatements, loadCopySource } from "./copy-season";
import { databaseErrorCode, UserError } from "./errors";
import { groupChoicesInput, organizationSeasonInput, weeksModeInput } from "./schemas";

/*
 * Organization seasons and the group seasons linked to them. See
 * "Organization season" and "Season (additions)" in docs/data-model.md.
 *
 * A season's `firstWeek` and `lastWeek` always hold its effective weeks. For
 * a season that inherits them they are a copy of its organization season's,
 * rewritten in the same transaction whenever those change, so the rest of
 * the app reads a season's weeks as before.
 *
 * Every write runs in one batch (one transaction) that first locks the
 * organization season's row, so two admins changing the same organization
 * season do not overlap. Conditions that must still hold when the batch
 * runs are checked by `failUnless`, which aborts the whole transaction.
 */

// --- Helpers ------------------------------------------------------------------

/** Locks the organization season's row until the end of the batch it starts. */
function lockOrganizationSeason(organizationSeasonId: string) {
  return getDb()
    .select({ id: organizationSeasons.id })
    .from(organizationSeasons)
    .where(eq(organizationSeasons.id, organizationSeasonId))
    .for("update");
}

/**
 * A statement that aborts the batch's transaction (division by zero) unless
 * `condition` holds when it runs. Runs against the organization season's row,
 * so it checks nothing once that row is gone; whatever then refers to it
 * fails on its foreign key instead.
 */
function failUnless(organizationSeasonId: string, condition: SQL) {
  return getDb()
    .select({ ok: sql<number>`1 / (case when ${condition} then 1 else 0 end)` })
    .from(organizationSeasons)
    .where(eq(organizationSeasons.id, organizationSeasonId));
}

/**
 * Runs the batch, turning the errors a concurrent change can cause into one
 * the admin can act on: look again and retry.
 */
async function runBatch(statements: [BatchItem<"pg">, ...BatchItem<"pg">[]]): Promise<unknown[]> {
  try {
    return await getDb().batch(statements);
  } catch (error) {
    const code = databaseErrorCode(error);
    if (code === "23505") {
      throw new UserError("alreadyLinked");
    }
    if (code === "22012" || code === "23503") {
      throw new UserError("organizationSeasonChanged");
    }
    throw error;
  }
}

/** Loads an organization season by id, or calls notFound(). */
async function loadOrganizationSeason(organizationSeasonId: unknown): Promise<OrganizationSeason> {
  if (typeof organizationSeasonId !== "string" || !isUuid(organizationSeasonId)) {
    notFound();
  }
  const [row] = await getDb()
    .select()
    .from(organizationSeasons)
    .where(eq(organizationSeasons.id, organizationSeasonId))
    .limit(1);
  if (!row) {
    notFound();
  }
  return row;
}

/** Loads an organization season the current user is an admin of, or calls notFound(). */
async function requireOrganizationSeasonAdmin(organizationSeasonId: unknown): Promise<OrganizationSeason> {
  const organizationSeason = await loadOrganizationSeason(organizationSeasonId);
  await requireMembership(organizationSeason.organizationId, "admin");
  return organizationSeason;
}

/** The organization season's weeks, as SQL, for a value written in the same statement. */
function organizationSeasonWeek(organizationSeasonId: string, column: "first_week" | "last_week"): SQL<string> {
  return sql<string>`(select ${sql.identifier(column)} from ${organizationSeasons} where ${organizationSeasons.id} = ${organizationSeasonId})`;
}

/**
 * Unlinks the seasons matching `where` from their organization seasons; each
 * keeps its effective weeks as its own. For a statement in a batch.
 */
export function unlinkSeasons(where: SQL) {
  return getDb()
    .update(seasons)
    .set({ organizationSeasonId: null, inheritsWeeks: false })
    .where(and(isNotNull(seasons.organizationSeasonId), where));
}

// --- Reading ------------------------------------------------------------------

/** A group season linked to an organization season, as the organization page lists it. */
export type LinkedSeason = {
  seasonId: string;
  seasonName: string;
  groupId: string;
  groupName: string;
  inheritsWeeks: boolean;
  firstWeek: string;
  lastWeek: string;
};

/** An organization season with the linked seasons the current user can open. */
export type OrganizationSeasonEntry = {
  id: string;
  name: string;
  firstWeek: string;
  lastWeek: string;
  linked: LinkedSeason[];
};

/**
 * The organization's seasons, latest first. Every member sees them; each
 * lists only the linked seasons the user can open (an admin: all of them).
 */
export async function listOrganizationSeasons(organizationId: string): Promise<OrganizationSeasonEntry[]> {
  const { user } = await requireMembership(organizationId);
  const db = getDb();
  const [rows, linkedRows, accessible] = await Promise.all([
    db
      .select()
      .from(organizationSeasons)
      .where(eq(organizationSeasons.organizationId, organizationId))
      .orderBy(desc(organizationSeasons.firstWeek), asc(organizationSeasons.name)),
    db
      .select({
        organizationSeasonId: organizationSeasons.id,
        seasonId: seasons.id,
        seasonName: seasons.name,
        groupId: groups.id,
        groupName: groups.name,
        inheritsWeeks: seasons.inheritsWeeks,
        firstWeek: seasons.firstWeek,
        lastWeek: seasons.lastWeek,
      })
      .from(seasons)
      .innerJoin(organizationSeasons, eq(organizationSeasons.id, seasons.organizationSeasonId))
      .innerJoin(groups, eq(groups.id, seasons.groupId))
      .where(eq(organizationSeasons.organizationId, organizationId)),
    getAccessibleGroups(user.id),
  ]);
  const scopes = new Map(accessible.map((a) => [a.group.id, a.scope]));
  const visible = linkedRows
    .filter((r) => {
      const scope = scopes.get(r.groupId);
      return scope !== undefined && seasonAccessIn(scope, r.seasonId) !== null;
    })
    .sort((a, b) => a.groupName.localeCompare(b.groupName, "sv"));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    firstWeek: row.firstWeek,
    lastWeek: row.lastWeek,
    linked: visible
      .filter((l) => l.organizationSeasonId === row.id)
      .map((l) => ({
        seasonId: l.seasonId,
        seasonName: l.seasonName,
        groupId: l.groupId,
        groupName: l.groupName,
        inheritsWeeks: l.inheritsWeeks,
        firstWeek: l.firstWeek,
        lastWeek: l.lastWeek,
      })),
  }));
}

/** A season of a group as the add-groups dialog offers it. */
export type SeasonOption = {
  id: string;
  name: string;
  firstWeek: string;
  lastWeek: string;
  /** Linked to another organization season, so it cannot be chosen. */
  linkedElsewhere: boolean;
};

/** A group of the organization as the add-groups dialog lists it. */
export type GroupToLink = {
  id: string;
  name: string;
  coachName: string | null;
  /** Its season already linked to this organization season, if any. */
  linkedSeason: { id: string; name: string } | null;
  /** All its seasons, latest first. */
  seasons: SeasonOption[];
  /** What is chosen at first. */
  suggestion: GroupChoice;
  /** The season a new one would be copied from; null when it would be empty. */
  copyFrom: string | null;
};

type GroupSeasonRow = {
  id: string;
  groupId: string;
  name: string;
  firstWeek: string;
  lastWeek: string;
  organizationSeasonId: string | null;
  createdAt: Date;
};

/** Every group of the organization and all their seasons. */
async function loadGroupsWithSeasons(organizationId: string) {
  const db = getDb();
  const [groupRows, seasonRows] = await Promise.all([
    db
      .select({ id: groups.id, name: groups.name, coachName: users.name })
      .from(groups)
      .leftJoin(users, eq(users.id, groups.ownerId))
      .where(eq(groups.organizationId, organizationId)),
    db
      .select({
        id: seasons.id,
        groupId: seasons.groupId,
        name: seasons.name,
        firstWeek: seasons.firstWeek,
        lastWeek: seasons.lastWeek,
        organizationSeasonId: seasons.organizationSeasonId,
        createdAt: seasons.createdAt,
      })
      .from(seasons)
      .innerJoin(groups, eq(groups.id, seasons.groupId))
      .where(eq(groups.organizationId, organizationId))
      .orderBy(desc(seasons.firstWeek), desc(seasons.createdAt)),
  ]);
  const byGroup = new Map<string, GroupSeasonRow[]>();
  for (const season of seasonRows) {
    byGroup.set(season.groupId, [...(byGroup.get(season.groupId) ?? []), season]);
  }
  return groupRows
    .map((g) => ({ ...g, seasons: byGroup.get(g.id) ?? [] }))
    .sort((a, b) => a.name.localeCompare(b.name, "sv"));
}

/**
 * The organization's groups for the add-groups dialog, each with a
 * prefilled choice: link its unlinked season that overlaps most, otherwise
 * create a new one. Admins only.
 */
export async function listGroupsToLink(organizationSeasonId: unknown): Promise<GroupToLink[]> {
  const organizationSeason = await requireOrganizationSeasonAdmin(organizationSeasonId);
  const all = await loadGroupsWithSeasons(organizationSeason.organizationId);
  return all.map((group) => {
    const linked = group.seasons.find((s) => s.organizationSeasonId === organizationSeason.id) ?? null;
    const suggested = suggestSeason(organizationSeason, group.seasons);
    return {
      id: group.id,
      name: group.name,
      coachName: group.coachName,
      linkedSeason: linked ? { id: linked.id, name: linked.name } : null,
      seasons: group.seasons.map((s) => ({
        id: s.id,
        name: s.name,
        firstWeek: s.firstWeek,
        lastWeek: s.lastWeek,
        linkedElsewhere: s.organizationSeasonId !== null,
      })),
      suggestion: suggested
        ? { groupId: group.id, action: "link", seasonId: suggested }
        : { groupId: group.id, action: "create" },
      copyFrom: latestSeason(group.seasons)?.name ?? null,
    };
  });
}

/** How a season is linked, for its setup page; null when it is not linked. */
export type SeasonLink = {
  organizationId: string;
  organizationName: string;
  organizationSeasonName: string;
  /** The organization season's weeks. */
  firstWeek: string;
  lastWeek: string;
  inheritsWeeks: boolean;
  /** The group's coach or an admin: may switch between inherited and own weeks. */
  canChangeWeeksMode: boolean;
  /** An admin of the organization: may unlink the season. */
  canUnlink: boolean;
};

/** The link of a season the user can view. Calls notFound() without view access. */
export async function getSeasonLink(seasonId: string): Promise<SeasonLink | null> {
  const { user, access } = await requireSeasonAccess(seasonId, "view");
  const [row] = await getDb()
    .select({
      organizationId: organizations.id,
      organizationName: organizations.name,
      organizationSeasonName: organizationSeasons.name,
      firstWeek: organizationSeasons.firstWeek,
      lastWeek: organizationSeasons.lastWeek,
      inheritsWeeks: seasons.inheritsWeeks,
    })
    .from(seasons)
    .innerJoin(organizationSeasons, eq(organizationSeasons.id, seasons.organizationSeasonId))
    .innerJoin(organizations, eq(organizations.id, organizationSeasons.organizationId))
    .where(eq(seasons.id, seasonId))
    .limit(1);
  if (!row) {
    return null;
  }
  const membership = await getMembership(user.id, row.organizationId);
  return {
    ...row,
    canChangeWeeksMode: access === "owner",
    canUnlink: membership?.isAdmin === true,
  };
}

// --- Organization seasons -------------------------------------------------------

/** Creates an organization season. Admins only. Returns its id. */
export async function createOrganizationSeason(organizationId: string, input: unknown): Promise<string> {
  await requireMembership(organizationId, "admin");
  const values = organizationSeasonInput.parse(input);
  const id = crypto.randomUUID();
  await getDb().insert(organizationSeasons).values({ id, organizationId, ...values });
  return id;
}

/**
 * The weeks the data of each given season occupies, as spans by season id:
 * allocations, week rows with a break or a note, and stored sessions within
 * the season's current weeks (one span from the first to the last), and its
 * events that overlap those weeks (from the first start to the last end).
 */
async function dataSpans(seasonIds: string[]): Promise<Map<string, DataSpan[]>> {
  const spans = new Map<string, DataSpan[]>();
  if (seasonIds.length === 0) {
    return spans;
  }
  const db = getDb();
  const within = (week: SQL | typeof focusAllocations.weekStart) =>
    sql`${week} between ${seasons.firstWeek} and ${seasons.lastWeek}`;
  const sessionWeek = sql`date_trunc('week', ${sessions.date})::date`;
  const eventStart = sql`date_trunc('week', ${events.startDate})::date`;
  const eventEnd = sql`date_trunc('week', ${events.endDate})::date`;
  const span = (first: SQL, last: SQL) => ({
    seasonId: seasons.id,
    firstWeek: sql<string>`min(${first})::text`,
    lastWeek: sql<string>`max(${last})::text`,
  });
  const ids = inArray(seasons.id, seasonIds);
  const results = await Promise.all([
    db
      .select(span(sql`${focusAllocations.weekStart}`, sql`${focusAllocations.weekStart}`))
      .from(focusAllocations)
      .innerJoin(focusItems, eq(focusItems.id, focusAllocations.focusItemId))
      .innerJoin(disciplines, eq(disciplines.id, focusItems.disciplineId))
      .innerJoin(seasons, eq(seasons.id, disciplines.seasonId))
      .where(and(ids, within(focusAllocations.weekStart)))
      .groupBy(seasons.id),
    db
      .select(span(sql`${seasonWeeks.weekStart}`, sql`${seasonWeeks.weekStart}`))
      .from(seasonWeeks)
      .innerJoin(seasons, eq(seasons.id, seasonWeeks.seasonId))
      .where(
        and(
          ids,
          within(sql`${seasonWeeks.weekStart}`),
          sql`(${seasonWeeks.isBreak} or ${seasonWeeks.note} is not null)`,
        ),
      )
      .groupBy(seasons.id),
    db
      .select(span(sessionWeek, sessionWeek))
      .from(sessions)
      .innerJoin(seasons, eq(seasons.id, sessions.seasonId))
      .where(and(ids, within(sessionWeek)))
      .groupBy(seasons.id),
    db
      .select(span(eventStart, eventEnd))
      .from(events)
      .innerJoin(seasons, eq(seasons.id, events.seasonId))
      .where(and(ids, sql`${eventStart} <= ${seasons.lastWeek}`, sql`${eventEnd} >= ${seasons.firstWeek}`))
      .groupBy(seasons.id),
  ]);
  for (const row of results.flat()) {
    spans.set(row.seasonId, [...(spans.get(row.seasonId) ?? []), { firstWeek: row.firstWeek, lastWeek: row.lastWeek }]);
  }
  return spans;
}

/**
 * Renames an organization season and changes its weeks. Admins only.
 *
 * Seasons that inherit the weeks follow them. One that has data it shows now
 * outside the new weeks gets its own weeks instead, the smallest range
 * covering the new weeks and that data (see weeksAfterChange). Returns how
 * many seasons got their own weeks. One transaction; if the weeks were
 * changed by someone else meanwhile, or a season started inheriting them
 * after its data was checked, nothing changes and the admin is asked to
 * look again. A save that keeps the weeks writes only the name.
 */
export async function updateOrganizationSeason(organizationSeasonId: unknown, input: unknown): Promise<number> {
  const organizationSeason = await requireOrganizationSeasonAdmin(organizationSeasonId);
  const values = organizationSeasonInput.parse(input);
  const db = getDb();
  const id = organizationSeason.id;
  if (sameWeeks(values, organizationSeason)) {
    // Only the name: the weeks may have been changed by someone else since
    // they were read, and writing the ones read would undo that.
    await db.update(organizationSeasons).set({ name: values.name }).where(eq(organizationSeasons.id, id));
    return 0;
  }

  const inheriting = await db
    .select({ id: seasons.id, firstWeek: seasons.firstWeek, lastWeek: seasons.lastWeek })
    .from(seasons)
    .where(and(eq(seasons.organizationSeasonId, id), eq(seasons.inheritsWeeks, true)));
  const spans = await dataSpans(inheriting.map((s) => s.id));
  const ownWeeks = inheriting.flatMap((season) => {
    const after = weeksAfterChange(season, values, spans.get(season.id) ?? []);
    return after.inherits ? [] : [{ id: season.id, firstWeek: after.firstWeek, lastWeek: after.lastWeek }];
  });

  // Only the seasons whose data was checked follow. One that started
  // inheriting since (switched back, or newly linked) was not checked, so the
  // whole change stops and the admin is asked to look again.
  const checkedIds = inheriting.map((s) => s.id);
  const uncheckedInheriting = db
    .select({ one: sql`1` })
    .from(seasons)
    .where(
      and(
        eq(seasons.organizationSeasonId, id),
        eq(seasons.inheritsWeeks, true),
        checkedIds.length > 0 ? notInArray(seasons.id, checkedIds) : undefined,
      ),
    );
  const follow: BatchItem<"pg">[] =
    checkedIds.length > 0
      ? [
          db
            .update(seasons)
            .set({ firstWeek: values.firstWeek, lastWeek: values.lastWeek })
            .where(
              and(
                inArray(seasons.id, checkedIds),
                eq(seasons.organizationSeasonId, id),
                eq(seasons.inheritsWeeks, true),
              ),
            ),
        ]
      : [];

  await runBatch([
    lockOrganizationSeason(id),
    failUnless(
      id,
      sql`${organizationSeasons.firstWeek} = ${organizationSeason.firstWeek} and ${organizationSeasons.lastWeek} = ${organizationSeason.lastWeek}`,
    ),
    failUnless(id, sql`not exists (${uncheckedInheriting})`),
    db.update(organizationSeasons).set(values).where(eq(organizationSeasons.id, id)),
    ...ownWeeks.map((s) =>
      db
        .update(seasons)
        .set({ firstWeek: s.firstWeek, lastWeek: s.lastWeek, inheritsWeeks: false })
        .where(and(eq(seasons.id, s.id), eq(seasons.organizationSeasonId, id), eq(seasons.inheritsWeeks, true))),
    ),
    ...follow,
  ]);
  return ownWeeks.length;
}

/**
 * Deletes an organization season. Its seasons are unlinked and keep their
 * effective weeks as their own; no group season is deleted. Admins only.
 */
export async function deleteOrganizationSeason(organizationSeasonId: unknown): Promise<void> {
  const organizationSeason = await requireOrganizationSeasonAdmin(organizationSeasonId);
  const db = getDb();
  await runBatch([
    lockOrganizationSeason(organizationSeason.id),
    unlinkSeasons(eq(seasons.organizationSeasonId, organizationSeason.id)),
    db.delete(organizationSeasons).where(eq(organizationSeasons.id, organizationSeason.id)),
  ]);
}

// --- Linking --------------------------------------------------------------------

/**
 * Adds groups to an organization season, as the admin chose per group: link
 * one of its seasons that is not linked yet, or create a new one. Groups left
 * out are skipped. Admins only.
 *
 * A linked season keeps its name; it inherits the weeks when its own are the
 * same, and keeps its own otherwise. A new season gets the organization
 * season's name, inherits its weeks, and is a copy of the group's latest
 * season (training slots, disciplines and focus items), or empty when the
 * group has none. One transaction; if a group or season changed meanwhile,
 * nothing changes and the admin is asked to look again.
 */
export async function addGroupsToOrganizationSeason(organizationSeasonId: unknown, input: unknown): Promise<void> {
  const organizationSeason = await requireOrganizationSeasonAdmin(organizationSeasonId);
  const choices = groupChoicesInput.parse(input);
  if (choices.length === 0) {
    return;
  }
  const id = organizationSeason.id;
  const all = await loadGroupsWithSeasons(organizationSeason.organizationId);
  const toAdd: GroupToAdd[] = all.map((g) => ({
    id: g.id,
    linkedSeasonId: g.seasons.find((s) => s.organizationSeasonId === id)?.id ?? null,
    seasons: g.seasons,
  }));
  const problem = checkGroupChoices(toAdd, choices);
  if (problem) {
    throw new UserError(problem);
  }

  const db = getDb();
  const byGroup = new Map(all.map((g) => [g.id, g]));
  const statements: BatchItem<"pg">[] = [];
  const touched: string[] = [];
  for (const choice of choices) {
    if (choice.action === "link") {
      touched.push(choice.seasonId);
      statements.push(
        db
          .update(seasons)
          .set({
            organizationSeasonId: id,
            // Compared with the organization season's weeks as they are when
            // this runs, after the lock.
            inheritsWeeks: sql`(${seasons.firstWeek} = ${organizationSeasonWeek(id, "first_week")}
              and ${seasons.lastWeek} = ${organizationSeasonWeek(id, "last_week")})`,
          })
          .where(
            and(
              eq(seasons.id, choice.seasonId),
              eq(seasons.groupId, choice.groupId),
              sql`${seasons.organizationSeasonId} is null`,
            ),
          ),
      );
      continue;
    }
    const newSeasonId = crypto.randomUUID();
    touched.push(newSeasonId);
    const source = latestSeason(byGroup.get(choice.groupId)?.seasons ?? []);
    const rows = planSeasonCopy(
      source
        ? await loadCopySource(source.id, false)
        : { trainingSlots: [], disciplines: [], focusItems: [], allocations: [] },
      newSeasonId,
      () => crypto.randomUUID(),
      null,
    );
    statements.push(
      db.insert(seasons).values({
        id: newSeasonId,
        groupId: choice.groupId,
        name: organizationSeason.name,
        firstWeek: organizationSeasonWeek(id, "first_week"),
        lastWeek: organizationSeasonWeek(id, "last_week"),
        organizationSeasonId: id,
        inheritsWeeks: true,
      }),
      ...copyRowStatements(rows),
    );
  }

  // Every season chosen or created is now linked, and its group is still in
  // the organization: otherwise nothing is written.
  const linkedNow = db
    .select({ n: sql<number>`count(*)` })
    .from(seasons)
    .innerJoin(groups, eq(groups.id, seasons.groupId))
    .where(
      and(
        inArray(seasons.id, touched),
        eq(seasons.organizationSeasonId, id),
        eq(groups.organizationId, organizationSeason.organizationId),
      ),
    );
  await runBatch([
    lockOrganizationSeason(id),
    ...statements,
    failUnless(id, sql`(${linkedNow}) = ${touched.length}`),
  ]);
}

/** A linked season with its organization season, or notFound(). */
async function loadLinkedSeason(seasonId: string) {
  const [row] = await getDb()
    .select({
      organizationSeasonId: organizationSeasons.id,
      organizationId: organizationSeasons.organizationId,
    })
    .from(seasons)
    .innerJoin(organizationSeasons, eq(organizationSeasons.id, seasons.organizationSeasonId))
    .where(eq(seasons.id, seasonId))
    .limit(1);
  if (!row) {
    throw new UserError("seasonNotLinked");
  }
  return row;
}

/**
 * Lets a linked season inherit its organization season's weeks again, or
 * keeps its current weeks as its own. The group's coach or an admin of the
 * organization. Inheriting replaces the season's own weeks; data outside the
 * inherited weeks is kept but not shown, as when a season's weeks shrink.
 */
export async function setSeasonWeeksMode(seasonId: string, mode: unknown): Promise<void> {
  await requireSeasonOwner(seasonId);
  const choice = weeksModeInput.parse(mode);
  const link = await loadLinkedSeason(seasonId);
  const db = getDb();
  const where = and(eq(seasons.id, seasonId), eq(seasons.organizationSeasonId, link.organizationSeasonId));
  const statement =
    choice === "own"
      ? db.update(seasons).set({ inheritsWeeks: false }).where(where)
      : db
          .update(seasons)
          .set({
            inheritsWeeks: true,
            firstWeek: organizationSeasonWeek(link.organizationSeasonId, "first_week"),
            lastWeek: organizationSeasonWeek(link.organizationSeasonId, "last_week"),
          })
          .where(where);
  await runBatch([lockOrganizationSeason(link.organizationSeasonId), statement]);
}

/**
 * Unlinks a season from its organization season; it keeps its effective
 * weeks as its own. Admins of the organization only.
 */
export async function unlinkSeason(seasonId: string): Promise<void> {
  // Admins have the owner's rights on every group of their organization.
  await requireSeasonOwner(seasonId);
  const link = await loadLinkedSeason(seasonId);
  await requireMembership(link.organizationId, "admin");
  await runBatch([
    lockOrganizationSeason(link.organizationSeasonId),
    unlinkSeasons(
      and(eq(seasons.id, seasonId), eq(seasons.organizationSeasonId, link.organizationSeasonId))!,
    ),
  ]);
}

