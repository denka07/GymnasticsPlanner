import "server-only";

import { and, asc, desc, eq, inArray, not } from "drizzle-orm";
import { notFound } from "next/navigation";

import { getDb } from "@/db";
import { groups, organizations, seasons, sessions, users, type Group, type Season } from "@/db/schema";
import {
  canEdit,
  getAccessibleGroups,
  getMembership,
  requireGroupAccess,
  requireGroupOwner,
  requireGroupScope,
  requireMembership,
  type AccessLevel,
  type GroupScope,
} from "@/lib/access";
import { canOpenSeason } from "@/lib/access/levels";
import { requireUser } from "@/lib/auth";

import { pathnamesOfGroup, releaseBlobs } from "./attachment-files";
import { isCoachIn, lockOrganization } from "./organizations";
import { name } from "./schemas";

/** A session shared on its own, without access to its season. */
export type SharedSession = {
  id: string;
  date: string;
  startTime: string | null;
  seasonName: string;
};

export type GroupWithSeasons = {
  group: Group;
  /** Access to the whole group; null when only some seasons or sessions are shared. */
  access: AccessLevel | null;
  /** True when the user is the group's owner (in an organization: its coach). */
  isMine: boolean;
  /** The owner's (in an organization: the coach's) name; null for a group without a coach. */
  ownerName: string | null;
  /** The seasons the user can open, newest first. */
  seasons: Season[];
  /** Sessions shared on their own, by date. */
  sharedSessions: SharedSession[];
};

/** The parts of the groups the user can see: open seasons and sessions shared alone. */
async function fill(
  entries: { group: Group; scope: GroupScope; isMine: boolean; ownerName: string | null }[],
): Promise<GroupWithSeasons[]> {
  if (entries.length === 0) {
    return [];
  }
  const db = getDb();
  const sessionIds = entries.flatMap((e) => [...e.scope.sessions.keys()]);
  const [seasonRows, sessionRows] = await Promise.all([
    db
      .select()
      .from(seasons)
      .where(
        inArray(
          seasons.groupId,
          entries.map((e) => e.group.id),
        ),
      )
      .orderBy(desc(seasons.firstWeek), desc(seasons.createdAt)),
    sessionIds.length === 0
      ? []
      : db
          .select({
            id: sessions.id,
            date: sessions.date,
            startTime: sessions.startTime,
            seasonId: sessions.seasonId,
            seasonName: seasons.name,
          })
          .from(sessions)
          .innerJoin(seasons, eq(seasons.id, sessions.seasonId))
          .where(inArray(sessions.id, sessionIds))
          .orderBy(asc(sessions.date), asc(sessions.startTime)),
  ]);

  return entries.map(({ group, scope, isMine, ownerName }) => ({
    group,
    access: scope.access,
    isMine,
    ownerName,
    seasons: seasonRows.filter((s) => s.groupId === group.id && canOpenSeason(scope, s.id)),
    sharedSessions: sessionRows
      .filter((s) => scope.sessions.has(s.id) && !canOpenSeason(scope, s.seasonId))
      .map(({ id, date, startTime, seasonName }) => ({ id, date, startTime, seasonName })),
  }));
}

/**
 * The groups the current user can see, oldest first: their own and those
 * shared with them, each with only what the user can open.
 */
export async function listMyGroups(): Promise<GroupWithSeasons[]> {
  const user = await requireUser();
  return fill(await getAccessibleGroups(user.id));
}

/** The organization a group belongs to, as the group page shows it. */
export type GroupOrganization = {
  id: string;
  name: string;
  /** True when the user is an admin of the organization (manages its groups). */
  isAdmin: boolean;
  /** True when the user is a member of it (and so may open its page). */
  isMember: boolean;
};

/**
 * One group with the seasons (and sessions shared alone) the user can open,
 * and the organization it belongs to. Calls notFound() when the user can see
 * nothing in it.
 */
export async function getGroup(
  groupId: string,
): Promise<GroupWithSeasons & { organization: GroupOrganization | null }> {
  const { user, scope } = await requireGroupScope(groupId);
  const [row] = await getDb()
    .select({ group: groups, ownerName: users.name, organizationName: organizations.name })
    .from(groups)
    .leftJoin(users, eq(users.id, groups.ownerId))
    .leftJoin(organizations, eq(organizations.id, groups.organizationId))
    .where(eq(groups.id, groupId))
    .limit(1);
  const [result] = await fill([
    { group: row.group, scope, isMine: row.group.ownerId === user.id, ownerName: row.ownerName },
  ]);
  let organization: GroupOrganization | null = null;
  if (row.group.organizationId) {
    const membership = await getMembership(user.id, row.group.organizationId);
    organization = {
      id: row.group.organizationId,
      name: row.organizationName ?? "",
      isAdmin: membership?.isAdmin ?? false,
      isMember: membership !== null,
    };
  }
  return { ...result, organization };
}

/**
 * Creates a group and returns its id: owned by the current user, or, with
 * `organizationId`, in that organization with the current user as its coach
 * (who must have the coach role there).
 */
export async function createGroup(input: {
  name: unknown;
  organizationId?: string;
}): Promise<string> {
  const organizationId = input.organizationId;
  const user = organizationId
    ? (await requireMembership(organizationId, "coach")).user
    : await requireUser();
  const groupName = name.parse(input.name);
  const db = getDb();
  if (!organizationId) {
    const [row] = await db
      .insert(groups)
      .values({ ownerId: user.id, name: groupName })
      .returning({ id: groups.id });
    return row.id;
  }
  // The coach role is checked again after the organization is locked, so a
  // member removed meanwhile does not end up coaching the new group.
  const id = crypto.randomUUID();
  const [, , undone] = await db.batch([
    lockOrganization(organizationId),
    db.insert(groups).values({ id, ownerId: user.id, organizationId, name: groupName }),
    db
      .delete(groups)
      .where(and(eq(groups.id, id), not(isCoachIn(organizationId, user.id))))
      .returning({ id: groups.id }),
  ]);
  if (undone.length > 0) {
    notFound();
  }
  return id;
}

/** Renames a group. Needs edit access to the whole group. */
export async function renameGroup(
  groupId: string,
  input: { name: unknown },
): Promise<void> {
  await requireGroupAccess(groupId, "edit");
  const groupName = name.parse(input.name);
  await getDb()
    .update(groups)
    .set({ name: groupName })
    .where(eq(groups.id, groupId));
}

/**
 * Deletes the group and, by cascade, everything in it and its shares. Owner
 * only (for a group in an organization: its coach and the organization's admins).
 */
export async function deleteGroup(groupId: string): Promise<void> {
  await requireGroupOwner(groupId);
  const files = await pathnamesOfGroup(groupId);
  await getDb().delete(groups).where(eq(groups.id, groupId));
  // Attachments went by cascade; delete the stored files nothing refers to now.
  await releaseBlobs(files);
}

/** The groups the current user may add seasons to (edit access to the whole group), oldest first. */
export async function listEditableGroups(): Promise<{ id: string; name: string }[]> {
  const user = await requireUser();
  const accessible = await getAccessibleGroups(user.id);
  return accessible
    .filter((a) => canEdit(a.scope.access))
    .map((a) => ({ id: a.group.id, name: a.group.name }));
}
