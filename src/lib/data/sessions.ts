import "server-only";

import { and, asc, desc, eq, gte, inArray, lte, notInArray, or, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { ZodError } from "zod";

import { getDb } from "@/db";
import {
  activities,
  activityExercises,
  disciplines,
  events,
  exercises,
  focusAllocations,
  focusItems,
  groups,
  seasons,
  seasonWeeks,
  sessionParts,
  sessionPlans,
  sessions,
  stationExercises,
  stations,
  trainingSlots,
  type FocusLevel,
  type Group,
  type Season,
  type Session,
  type TrainingSlot,
  type User,
} from "@/db/schema";
import {
  allVisible,
  canEdit,
  getAccessibleGroups,
  getMembership,
  getSeasonAccess,
  requireSeasonAccess,
  requireSessionAccess,
  visibleTo,
  type AccessLevel,
} from "@/lib/access";
import { canOpenSession, isUuid } from "@/lib/access/levels";
import { requireUser } from "@/lib/auth";
import { keepsLink, withKeptLinks, type KeptLinks, type LinkOwner } from "@/lib/copy-links";
import { otherSeasonWindow, type CopySource } from "@/lib/copy-sources";
import { byName, canEditLink } from "@/lib/library";
import { mergeEvents, type ShownEvent } from "@/lib/organization-events";
import type { LinkedItem, LoadedPart } from "@/lib/outline";
import { copyMapping } from "@/lib/session-plans";
import { weekSessions, type WeekEntry } from "@/lib/week-sessions";
import { addWeeks, isMonday, mondayOf, weekdayDate } from "@/lib/weeks";

import {
  copyAttachmentsStatements,
  loadAttachments,
  pathnamesOfSession,
  releaseBlobs,
  type AttachmentItem,
} from "./attachment-files";
import { hallsExist, listHallOptions, type HallOption } from "./halls";
import { loadOrganizationEventsOfSeason } from "./organization-events";
import { loadOutlines } from "./outlines";
import { copyPlansStatements, countPlans, loadPlans, type LoadedPlan } from "./session-plans";
import { loadStationLayouts, type DrawnLayoutItem } from "./station-layouts";
import {
  outlineInput,
  sessionDetailsInput,
  sessionTargetInput,
  type OutlineInput,
} from "./schemas";

function invalid(message = "invalid"): ZodError {
  return new ZodError([{ code: "custom", message, path: [], input: undefined }]);
}

// --- Reading ------------------------------------------------------------------

export type StoredSession = Session & {
  parts: LoadedPart[];
  attachments: AttachmentItem[];
  /** How many drawn plans the session has. */
  planCount: number;
};

/**
 * What the activity picker offers: the stations and exercises the user may
 * see, and which exercises each station supports.
 */
export type ActivityLibrary = {
  stations: LibraryPickItem[];
  exercises: LibraryPickItem[];
  /** Station id to the ids of the visible exercises it supports. */
  supports: Record<string, string[]>;
  /**
   * Stations that a new personal exercise created from the picker may be
   * linked to (canEditLink): every station the user can see, global ones
   * included.
   */
  editableStationIds: string[];
  /** The layouts of the stations that have one, by station id, to draw them small. */
  layouts: Record<string, DrawnLayoutItem[]>;
};

/** A station or exercise the picker offers, marked when it is global. */
export type LibraryPickItem = LinkedItem & { global: boolean };

export type WeekFocus = {
  disciplineId: string;
  name: string;
  items: { id: string; name: string; level: FocusLevel }[];
};

/** Everything the week page shows; keep its loading in this one function. */
export type WeekPlan = {
  access: AccessLevel;
  group: Pick<Group, "id" | "name">;
  season: Season;
  weekStart: string;
  previousWeek: string | null;
  nextWeek: string | null;
  isBreak: boolean;
  note: string | null;
  /**
   * The season's own events and, read-only, its group's organization's
   * events that overlap the week, together by start date
   * (src/lib/organization-events.ts).
   */
  events: ShownEvent[];
  /** True when the user is an admin of the organization whose events are shown, who edits them there. */
  isOrganizationAdmin: boolean;
  /** By discipline sort order; disciplines without focus that week are left out. */
  focus: WeekFocus[];
  trainingSlots: TrainingSlot[];
  sessions: WeekEntry<StoredSession>[];
  /**
   * Sessions with at least one part to copy from, newest first: all of the
   * season's, and those of other seasons the user can open near this week
   * (see src/lib/copy-sources.ts). Empty without edit access.
   */
  copySources: CopySource[];
  /** For linking activities; null without edit access. */
  library: ActivityLibrary | null;
  /** Every hall, for showing and choosing a session's hall. */
  halls: HallOption[];
};

/** True when `weekStart` is a Monday within the season. */
function isSeasonWeek(season: Pick<Season, "firstWeek" | "lastWeek">, weekStart: string): boolean {
  try {
    return isMonday(weekStart) && weekStart >= season.firstWeek && weekStart <= season.lastWeek;
  } catch {
    return false;
  }
}

/**
 * The sessions with content that "Kopiera från pass …" offers on a week page,
 * newest first: every one in the season, and those in other seasons the user
 * can open (other groups' included, and sessions shared on their own) within
 * the window around the week. Copying checks access to the source again.
 */
async function loadCopySources(user: User, seasonId: string, weekStart: string): Promise<CopySource[]> {
  const accessible = await getAccessibleGroups(user.id);
  const scopes = new Map(accessible.map((a) => [a.group.id, a.scope]));
  const groupIds = [...scopes.keys()].filter(isUuid);
  if (groupIds.length === 0) {
    return [];
  }
  const { from, to } = otherSeasonWindow(weekStart);
  const rows = await getDb()
    .select({
      id: sessions.id,
      seasonId: sessions.seasonId,
      groupId: seasons.groupId,
      groupName: groups.name,
      seasonName: seasons.name,
      date: sessions.date,
      startTime: sessions.startTime,
      endTime: sessions.endTime,
      location: sessions.location,
      hallId: sessions.hallId,
      partCount: sql<number>`count(${sessionParts.id})::int`,
      planCount: sql<number>`(select count(*)::int from ${sessionPlans} where ${sessionPlans.sessionId} = ${sessions.id})`,
    })
    .from(sessions)
    .innerJoin(seasons, eq(seasons.id, sessions.seasonId))
    .innerJoin(groups, eq(groups.id, seasons.groupId))
    .innerJoin(sessionParts, eq(sessionParts.sessionId, sessions.id))
    .where(
      and(
        inArray(seasons.groupId, groupIds),
        or(eq(sessions.seasonId, seasonId), and(gte(sessions.date, from), lte(sessions.date, to))),
      ),
    )
    .groupBy(sessions.id, seasons.id, groups.id)
    .orderBy(desc(sessions.date), desc(sessions.startTime));
  return rows.flatMap(({ groupId, ...source }) => {
    const scope = scopes.get(groupId);
    return scope && canOpenSession(scope, source.seasonId, source.id) ? [source] : [];
  });
}

/**
 * Loads one week of a season. Calls notFound() without view access, or when
 * `weekStart` is not a Monday within the season.
 */
export async function getWeekPlan(seasonId: string, weekStart: string): Promise<WeekPlan> {
  const { user, access } = await requireSeasonAccess(seasonId, "view");
  const db = getDb();
  const [row] = await db
    .select({
      season: seasons,
      group: { id: groups.id, name: groups.name, organizationId: groups.organizationId },
    })
    .from(seasons)
    .innerJoin(groups, eq(groups.id, seasons.groupId))
    .where(eq(seasons.id, seasonId))
    .limit(1);
  if (!row || !isSeasonWeek(row.season, weekStart)) {
    notFound();
  }
  const sunday = weekdayDate(weekStart, 7);
  const { organizationId, ...group } = row.group;

  const [slots, weekRows, eventRows, organizationEventRows, membership, focusRows, sessionRows, sourceRows] = await Promise.all([
    db
      .select()
      .from(trainingSlots)
      .where(eq(trainingSlots.seasonId, seasonId))
      .orderBy(asc(trainingSlots.weekday)),
    db
      .select()
      .from(seasonWeeks)
      .where(and(eq(seasonWeeks.seasonId, seasonId), eq(seasonWeeks.weekStart, weekStart)))
      .limit(1),
    db
      .select()
      .from(events)
      .where(
        and(
          eq(events.seasonId, seasonId),
          lte(events.startDate, sunday),
          gte(events.endDate, weekStart),
        ),
      )
      .orderBy(asc(events.startDate), asc(events.name)),
    // Visible to everyone who may open the season, members or not.
    loadOrganizationEventsOfSeason(seasonId, { start: weekStart, end: sunday }),
    organizationId ? getMembership(user.id, organizationId) : Promise.resolve(null),
    db
      .select({
        disciplineId: disciplines.id,
        disciplineName: disciplines.name,
        itemId: focusItems.id,
        itemName: focusItems.name,
        level: focusAllocations.level,
      })
      .from(focusAllocations)
      .innerJoin(focusItems, eq(focusItems.id, focusAllocations.focusItemId))
      .innerJoin(disciplines, eq(disciplines.id, focusItems.disciplineId))
      .where(and(eq(disciplines.seasonId, seasonId), eq(focusAllocations.weekStart, weekStart)))
      .orderBy(
        asc(disciplines.sortOrder),
        asc(disciplines.name),
        asc(focusItems.sortOrder),
        asc(focusItems.name),
      ),
    db
      .select()
      .from(sessions)
      .where(
        and(eq(sessions.seasonId, seasonId), gte(sessions.date, weekStart), lte(sessions.date, sunday)),
      ),
    canEdit(access) ? loadCopySources(user, seasonId, weekStart) : Promise.resolve([]),
  ]);

  const sessionIds = sessionRows.map((s) => s.id);
  const [outlines, files, library, hallOptions, planCounts] = await Promise.all([
    loadOutlines(sessionIds),
    loadAttachments(sessionIds),
    canEdit(access) ? loadActivityLibrary() : null,
    listHallOptions(),
    countPlans(sessionIds),
  ]);
  const stored: StoredSession[] = sessionRows.map((s) => ({
    ...s,
    parts: outlines.get(s.id) ?? [],
    attachments: files.get(s.id) ?? [],
    planCount: planCounts.get(s.id) ?? 0,
  }));
  const week = weekRows[0];
  const isBreak = week?.isBreak ?? false;

  const focus: WeekFocus[] = [];
  for (const r of focusRows) {
    let group = focus.at(-1);
    if (!group || group.disciplineId !== r.disciplineId) {
      group = { disciplineId: r.disciplineId, name: r.disciplineName, items: [] };
      focus.push(group);
    }
    group.items.push({ id: r.itemId, name: r.itemName, level: r.level });
  }

  const organization =
    organizationId && organizationEventRows.length > 0
      ? { id: organizationId, name: organizationEventRows[0].organizationName }
      : null;
  const previous = addWeeks(weekStart, -1);
  const next = addWeeks(weekStart, 1);
  return {
    access,
    group,
    season: row.season,
    weekStart,
    previousWeek: previous >= row.season.firstWeek ? previous : null,
    nextWeek: next <= row.season.lastWeek ? next : null,
    isBreak,
    note: week?.note ?? null,
    events: mergeEvents(eventRows, organizationEventRows, organization),
    isOrganizationAdmin: organization !== null && membership?.isAdmin === true,
    focus,
    trainingSlots: slots,
    sessions: weekSessions(slots, weekStart, isBreak, stored),
    copySources: sourceRows,
    library,
    halls: hallOptions,
  };
}

/** One session for editing on its own, for whoever has edit access to just it. */
export type SessionEditor = {
  access: AccessLevel;
  group: Pick<Group, "id" | "name">;
  season: Pick<Season, "id" | "name">;
  /** True when the user can also open the season (and so its week page). */
  canOpenSeason: boolean;
  session: StoredSession;
  weekStart: string;
  library: ActivityLibrary;
  halls: HallOption[];
};

/**
 * Loads one stored session for the single-session editor. Calls notFound()
 * without edit access to the session.
 */
export async function getSessionEditor(sessionId: string): Promise<SessionEditor> {
  const { user, access } = await requireSessionAccess(sessionId, "edit");
  const [row] = await getDb()
    .select({
      session: sessions,
      season: { id: seasons.id, name: seasons.name },
      group: { id: groups.id, name: groups.name },
    })
    .from(sessions)
    .innerJoin(seasons, eq(seasons.id, sessions.seasonId))
    .innerJoin(groups, eq(groups.id, seasons.groupId))
    .where(eq(sessions.id, sessionId))
    .limit(1);
  const [outlines, files, library, seasonAccess, hallOptions, planCounts] = await Promise.all([
    loadOutlines([sessionId]),
    loadAttachments([sessionId]),
    loadActivityLibrary(),
    getSeasonAccess(user.id, row.season.id),
    listHallOptions(),
    countPlans([sessionId]),
  ]);
  return {
    access,
    group: row.group,
    season: row.season,
    canOpenSeason: seasonAccess !== null,
    session: {
      ...row.session,
      parts: outlines.get(sessionId) ?? [],
      attachments: files.get(sessionId) ?? [],
      planCount: planCounts.get(sessionId) ?? 0,
    },
    weekStart: mondayOf(row.session.date),
    library,
    halls: hallOptions,
  };
}

/** The stations and exercises the user may link to activities. */
async function loadActivityLibrary(): Promise<ActivityLibrary> {
  const user = await requireUser();
  const db = getDb();
  const [stationRows, exerciseRows, supportRows] = await Promise.all([
    db
      .select({ id: stations.id, name: stations.name, scope: stations.scope, ownerId: stations.ownerId })
      .from(stations)
      .where(visibleTo(stations, user)),
    db
      .select({ id: exercises.id, name: exercises.name, scope: exercises.scope })
      .from(exercises)
      .where(visibleTo(exercises, user)),
    db
      .select({ stationId: stationExercises.stationId, exerciseId: stationExercises.exerciseId })
      .from(stationExercises)
      .innerJoin(stations, eq(stations.id, stationExercises.stationId))
      .innerJoin(exercises, eq(exercises.id, stationExercises.exerciseId))
      .where(and(visibleTo(stations, user), visibleTo(exercises, user))),
  ]);
  const supports: Record<string, string[]> = {};
  for (const r of supportRows) {
    (supports[r.stationId] ??= []).push(r.exerciseId);
  }
  const layouts: Record<string, DrawnLayoutItem[]> = {};
  for (const [stationId, items] of await loadStationLayouts(stationRows.map((s) => s.id))) {
    if (items.length > 0) {
      layouts[stationId] = items;
    }
  }
  return {
    stations: stationRows
      .map(({ id, name, scope }) => ({ id, name, global: scope === "global" }))
      .sort(byName),
    exercises: exerciseRows
      .map(({ id, name, scope }) => ({ id, name, global: scope === "global" }))
      .sort(byName),
    supports,
    editableStationIds: stationRows
      .filter((s) => canEditLink(s, { scope: "personal", ownerId: user.id }, user))
      .map((s) => s.id),
    layouts,
  };
}

// --- Resolving a target ---------------------------------------------------------

export type Resolved = { sessionId: string; seasonId: string; date: string };

/**
 * The session an edit goes to, with edit access checked. A placeholder is
 * stored first, copying its slot's date, times and location; if the slot
 * already has a session that week, that one is used.
 */
export async function resolveForEdit(input: unknown): Promise<Resolved> {
  const target = sessionTargetInput.parse(input);
  const db = getDb();
  if ("sessionId" in target) {
    await requireSessionAccess(target.sessionId, "edit");
    const [s] = await db
      .select({ seasonId: sessions.seasonId, date: sessions.date })
      .from(sessions)
      .where(eq(sessions.id, target.sessionId))
      .limit(1);
    return { sessionId: target.sessionId, ...s };
  }

  await requireSeasonAccess(target.seasonId, "edit");
  const [slot] = await db
    .select({ slot: trainingSlots, season: seasons })
    .from(trainingSlots)
    .innerJoin(seasons, eq(seasons.id, trainingSlots.seasonId))
    .where(and(eq(trainingSlots.id, target.trainingSlotId), eq(trainingSlots.seasonId, target.seasonId)))
    .limit(1);
  if (!slot || !isSeasonWeek(slot.season, target.weekStart)) {
    throw invalid("weekOutsideSeason");
  }
  const sunday = weekdayDate(target.weekStart, 7);
  const findExisting = () =>
    db
      .select({ id: sessions.id, date: sessions.date })
      .from(sessions)
      .where(
        and(
          eq(sessions.trainingSlotId, slot.slot.id),
          gte(sessions.date, target.weekStart),
          lte(sessions.date, sunday),
        ),
      )
      .limit(1);
  const [existing] = await findExisting();
  if (existing) {
    return { sessionId: existing.id, seasonId: target.seasonId, date: existing.date };
  }
  const [breakRow] = await db
    .select({ isBreak: seasonWeeks.isBreak })
    .from(seasonWeeks)
    .where(and(eq(seasonWeeks.seasonId, target.seasonId), eq(seasonWeeks.weekStart, target.weekStart)))
    .limit(1);
  if (breakRow?.isBreak) {
    // A break week shows no placeholder to edit.
    throw invalid("breakWeek");
  }
  const date = weekdayDate(target.weekStart, slot.slot.weekday);
  const [created] = await db
    .insert(sessions)
    .values({
      seasonId: target.seasonId,
      date,
      startTime: slot.slot.startTime,
      endTime: slot.slot.endTime,
      location: slot.slot.location,
      hallId: slot.slot.hallId,
      trainingSlotId: slot.slot.id,
    })
    .onConflictDoNothing()
    .returning({ id: sessions.id });
  if (created) {
    return { sessionId: created.id, seasonId: target.seasonId, date };
  }
  // Stored by someone else meanwhile.
  const [raced] = await findExisting();
  if (!raced) {
    throw invalid();
  }
  return { sessionId: raced.id, seasonId: target.seasonId, date: raced.date };
}

// --- Writing --------------------------------------------------------------------

/**
 * Changes a session's date, times and location; returns its id. The date
 * must stay in the session's week, so the session stays on its week page and
 * its slot keeps one session per week.
 */
export async function updateSessionDetails(target: unknown, input: unknown): Promise<string> {
  const resolved = await resolveForEdit(target);
  const values = sessionDetailsInput.parse(input);
  if (mondayOf(values.date) !== mondayOf(resolved.date)) {
    throw invalid("dateOutsideWeek");
  }
  if (values.hallId && !(await hallsExist([values.hallId]))) {
    throw invalid("hallNotFound");
  }
  await getDb().update(sessions).set(values).where(eq(sessions.id, resolved.sessionId));
  return resolved.sessionId;
}

/** Marks a session cancelled or restores it; its content stays. */
export async function setSessionCancelled(target: unknown, cancelled: unknown): Promise<string> {
  const resolved = await resolveForEdit(target);
  if (typeof cancelled !== "boolean") {
    throw invalid();
  }
  await getDb()
    .update(sessions)
    .set({ isCancelled: cancelled })
    .where(eq(sessions.id, resolved.sessionId));
  return resolved.sessionId;
}

/** Adds an extra session (not tied to a slot) on a date within the season. */
export async function createExtraSession(seasonId: string, input: unknown): Promise<string> {
  await requireSeasonAccess(seasonId, "edit");
  const values = sessionDetailsInput.parse(input);
  if (values.hallId && !(await hallsExist([values.hallId]))) {
    throw invalid("hallNotFound");
  }
  const db = getDb();
  const [season] = await db
    .select({ firstWeek: seasons.firstWeek, lastWeek: seasons.lastWeek })
    .from(seasons)
    .where(eq(seasons.id, seasonId))
    .limit(1);
  if (!isSeasonWeek(season, mondayOf(values.date))) {
    throw invalid("weekOutsideSeason");
  }
  const [row] = await db
    .insert(sessions)
    .values({ seasonId, ...values })
    .returning({ id: sessions.id });
  return row.id;
}

/** Deletes an extra session. Sessions tied to a training slot cannot be deleted. */
export async function deleteSession(sessionId: string): Promise<void> {
  await requireSessionAccess(sessionId, "edit");
  const db = getDb();
  const [row] = await db
    .select({ trainingSlotId: sessions.trainingSlotId })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);
  if (row.trainingSlotId !== null) {
    throw invalid("slotSession");
  }
  const files = await pathnamesOfSession(sessionId);
  await db.delete(sessions).where(eq(sessions.id, sessionId));
  // Its attachments went by cascade; delete the files no copy refers to.
  await releaseBlobs(files);
}

/**
 * Throws unless every id that is new to this session is unused anywhere, so
 * an upsert by id can never touch another session's rows.
 */
async function checkNewIds(
  table: typeof sessionParts | typeof activities,
  ids: string[],
  known: Set<string>,
) {
  const fresh = ids.filter((i) => !known.has(i));
  if (fresh.length === 0) {
    return;
  }
  const taken = await getDb()
    .select({ id: table.id })
    .from(table)
    .where(inArray(table.id, fresh))
    .limit(1);
  if (taken.length > 0) {
    throw invalid();
  }
}

/**
 * Throws unless the user may see every station and exercise the outline
 * links that the session does not link already. Links the session already
 * has stay allowed, so an editor can keep items someone else linked.
 */
async function checkNewLinks(
  sessionId: string,
  outline: OutlineInput,
  existingStationIds: Set<string>,
) {
  const stationIds = new Set(
    outline.flatMap((p) => p.activities.flatMap((a) => (a.stationId ? [a.stationId] : []))),
  );
  const exerciseIds = new Set(outline.flatMap((p) => p.activities.flatMap((a) => a.exerciseIds)));
  if (stationIds.size === 0 && exerciseIds.size === 0) {
    return;
  }
  const db = getDb();
  const linkedExercises =
    exerciseIds.size === 0
      ? []
      : await db
          .select({ id: activityExercises.exerciseId })
          .from(activityExercises)
          .innerJoin(activities, eq(activities.id, activityExercises.activityId))
          .innerJoin(sessionParts, eq(sessionParts.id, activities.sessionPartId))
          .where(eq(sessionParts.sessionId, sessionId));
  const known = new Set(linkedExercises.map((e) => e.id));
  const user = await requireUser();
  const [stationsOk, exercisesOk] = await Promise.all([
    allVisible(stations, user, [...stationIds].filter((i) => !existingStationIds.has(i))),
    allVisible(exercises, user, [...exerciseIds].filter((i) => !known.has(i))),
  ]);
  if (!stationsOk || !exercisesOk) {
    throw invalid();
  }
}

/** The statements that make a session's outline equal `outline`. */
async function outlineStatements(sessionId: string, outline: OutlineInput) {
  const db = getDb();
  const [existingParts, existingActivities] = await Promise.all([
    db.select({ id: sessionParts.id }).from(sessionParts).where(eq(sessionParts.sessionId, sessionId)),
    db
      .select({ id: activities.id, stationId: activities.stationId })
      .from(activities)
      .innerJoin(sessionParts, eq(sessionParts.id, activities.sessionPartId))
      .where(eq(sessionParts.sessionId, sessionId)),
  ]);
  const partIds = outline.map((p) => p.id);
  const activityIds = outline.flatMap((p) => p.activities.map((a) => a.id));
  const existingStationIds = new Set(
    existingActivities.flatMap((a) => (a.stationId ? [a.stationId] : [])),
  );
  await Promise.all([
    checkNewIds(sessionParts, partIds, new Set(existingParts.map((p) => p.id))),
    checkNewIds(activities, activityIds, new Set(existingActivities.map((a) => a.id))),
    checkNewLinks(sessionId, outline, existingStationIds),
  ]);

  const partsOfSession = db
    .select({ id: sessionParts.id })
    .from(sessionParts)
    .where(eq(sessionParts.sessionId, sessionId));
  const statements = [
    // Removed activities, including ones under parts that stay.
    db
      .delete(activities)
      .where(
        and(
          inArray(activities.sessionPartId, partsOfSession),
          activityIds.length > 0 ? notInArray(activities.id, activityIds) : undefined,
        ),
      ),
    db
      .delete(sessionParts)
      .where(
        and(
          eq(sessionParts.sessionId, sessionId),
          partIds.length > 0 ? notInArray(sessionParts.id, partIds) : undefined,
        ),
      ),
  ] as const;
  const writes = [];
  if (outline.length > 0) {
    writes.push(
      db
        .insert(sessionParts)
        .values(
          outline.map((p, i) => ({
            id: p.id,
            sessionId,
            title: p.title,
            sortOrder: i,
            durationMinutes: p.durationMinutes,
          })),
        )
        .onConflictDoUpdate({
          target: sessionParts.id,
          // The session never changes: new ids were checked to be unused.
          set: {
            title: sql`excluded.title`,
            sortOrder: sql`excluded.sort_order`,
            durationMinutes: sql`excluded.duration_minutes`,
          },
        }),
    );
  }
  const activityRows = outline.flatMap((p) =>
    p.activities.map((a, i) => ({
      id: a.id,
      sessionPartId: p.id,
      stationId: a.stationId,
      text: a.text,
      sortOrder: i,
    })),
  );
  if (activityRows.length > 0) {
    writes.push(
      db
        .insert(activities)
        .values(activityRows)
        .onConflictDoUpdate({
          target: activities.id,
          // An activity may move to another part of the same session.
          set: {
            sessionPartId: sql`excluded.session_part_id`,
            stationId: sql`excluded.station_id`,
            text: sql`excluded.text`,
            sortOrder: sql`excluded.sort_order`,
          },
        }),
    );
  }
  // Exercise links are rewritten whole: cleared for every activity of the
  // session (after the upserts, so moved activities are included), then
  // inserted again in order.
  writes.push(
    db.delete(activityExercises).where(
      inArray(
        activityExercises.activityId,
        db.select({ id: activities.id }).from(activities).where(inArray(activities.sessionPartId, partsOfSession)),
      ),
    ),
  );
  const exerciseRows = outline.flatMap((p) =>
    p.activities.flatMap((a) =>
      a.exerciseIds.map((exerciseId, i) => ({ activityId: a.id, exerciseId, sortOrder: i })),
    ),
  );
  if (exerciseRows.length > 0) {
    writes.push(db.insert(activityExercises).values(exerciseRows));
  }
  // Upserts first: an activity moved out of a removed part must already point
  // at its new part when the removed part's cascade runs.
  return [...writes, ...statements];
}

/**
 * Makes a session's parts and activities equal the given outline, in one
 * transaction: rows whose ids are kept are updated (so done flags survive),
 * new ids are inserted, missing ones deleted, and sort orders rewritten.
 * Returns the session id (new when a placeholder was stored).
 */
export async function saveSessionOutline(target: unknown, input: unknown): Promise<string> {
  const outline = outlineInput.parse(input);
  const resolved = await resolveForEdit(target);
  const statements = await outlineStatements(resolved.sessionId, outline);
  await getDb().batch(statements as [(typeof statements)[number], ...typeof statements]);
  return resolved.sessionId;
}

/**
 * Replaces the target's parts and activities with copies of the source's,
 * durations included; done flags start cleared and the note is not copied.
 * The source's attachments are added to the target's own, pointing at the
 * same stored files. The source's drawn plans replace the target's, part
 * plans applying to the copied parts at the same positions.
 * Links to another user's personal stations and exercises are kept only when
 * that user owns the target's group; otherwise they become text, and placed
 * stations adapted copies (src/lib/copy-links.ts).
 * Needs view access to the source and edit access to the target. Returns the
 * target session id and its new outline.
 */
export async function copySessionContent(
  sourceSessionId: string,
  target: unknown,
): Promise<{ sessionId: string; parts: LoadedPart[] }> {
  if (!isUuid(sourceSessionId)) {
    notFound();
  }
  await requireSessionAccess(sourceSessionId, "view");
  const resolved = await resolveForEdit(target);
  const user = await requireUser();
  if (resolved.sessionId === sourceSessionId) {
    throw invalid();
  }
  const db = getDb();
  const [outlines, sourcePlans, [targetGroup]] = await Promise.all([
    loadOutlines([sourceSessionId]),
    loadPlans(sourceSessionId),
    db
      .select({ ownerId: groups.ownerId })
      .from(seasons)
      .innerJoin(groups, eq(groups.id, seasons.groupId))
      .where(eq(seasons.id, resolved.seasonId))
      .limit(1),
  ]);
  const source = outlines.get(sourceSessionId) ?? [];
  const kept = await keptLinks(source, sourcePlans, user.id, targetGroup.ownerId);
  const parts: LoadedPart[] = withKeptLinks(
    source.map((p) => ({
      id: crypto.randomUUID(),
      title: p.title,
      durationMinutes: p.durationMinutes,
      activities: p.activities.map((a) => ({ ...a, id: crypto.randomUUID() })),
    })),
    kept,
  );
  // Deleting the parts deletes their activities too; the new rows start not done.
  const clear = db.delete(sessionParts).where(eq(sessionParts.sessionId, resolved.sessionId));
  const inserts = [];
  if (parts.length > 0) {
    inserts.push(
      db.insert(sessionParts).values(
        parts.map((p, i) => ({
          id: p.id,
          sessionId: resolved.sessionId,
          title: p.title,
          sortOrder: i,
          durationMinutes: p.durationMinutes,
        })),
      ),
    );
    const activityRows = parts.flatMap((p) =>
      p.activities.map((a, i) => ({
        id: a.id,
        sessionPartId: p.id,
        stationId: a.station?.id ?? null,
        text: a.text,
        sortOrder: i,
      })),
    );
    if (activityRows.length > 0) {
      inserts.push(db.insert(activities).values(activityRows));
    }
    const exerciseRows = parts.flatMap((p) =>
      p.activities.flatMap((a) =>
        a.exercises.map((e, i) => ({ activityId: a.id, exerciseId: e.id, sortOrder: i })),
      ),
    );
    if (exerciseRows.length > 0) {
      inserts.push(db.insert(activityExercises).values(exerciseRows));
    }
  }
  const copyFiles = await copyAttachmentsStatements(sourceSessionId, resolved.sessionId, user.id);
  const copyPlans = copyPlansStatements(sourcePlans, resolved.sessionId, copyMapping(source, parts), kept.stations);
  await db.batch([clear, ...inserts, ...copyFiles, ...copyPlans]);
  return { sessionId: resolved.sessionId, parts };
}

/**
 * The stations and exercises, among those the source's outline and plans
 * link to, that a copy by `userId` into a group owned by `groupOwnerId`
 * keeps (keepsLink).
 */
async function keptLinks(
  outline: readonly LoadedPart[],
  plans: readonly LoadedPlan[],
  userId: string,
  groupOwnerId: string | null,
): Promise<KeptLinks> {
  const stationIds = new Set<string>();
  const exerciseIds = new Set<string>();
  for (const a of outline.flatMap((p) => p.activities)) {
    if (a.station) stationIds.add(a.station.id);
    for (const e of a.exercises) exerciseIds.add(e.id);
  }
  for (const item of plans.flatMap((p) => p.items)) {
    if (item.content.kind === "station" && item.content.stationId) stationIds.add(item.content.stationId);
  }
  const db = getDb();
  const [stationRows, exerciseRows] = await Promise.all([
    stationIds.size === 0
      ? []
      : db
          .select({ id: stations.id, scope: stations.scope, ownerId: stations.ownerId })
          .from(stations)
          .where(inArray(stations.id, [...stationIds])),
    exerciseIds.size === 0
      ? []
      : db
          .select({ id: exercises.id, scope: exercises.scope, ownerId: exercises.ownerId })
          .from(exercises)
          .where(inArray(exercises.id, [...exerciseIds])),
  ]);
  const keep = (rows: LinkOwner[]) =>
    new Set(rows.filter((r) => keepsLink(r, userId, groupOwnerId)).map((r) => r.id));
  return { stations: keep(stationRows), exercises: keep(exerciseRows) };
}
