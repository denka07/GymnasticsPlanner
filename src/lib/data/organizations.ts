import "server-only";

import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/pg-core";
import { notFound } from "next/navigation";

import { getDb } from "@/db";
import {
  groups,
  memberships,
  organizations,
  seasons,
  sessions,
  shares,
  users,
  type Membership,
  type User,
} from "@/db/schema";
import { getAccessibleGroups, requireMembership } from "@/lib/access";
import { isUuid } from "@/lib/access/levels";
import { requireUser } from "@/lib/auth";
import {
  checkGroupFates,
  isMemberRecipient,
  keepsAnAdmin,
  sameIds,
  type GroupFate,
  type MemberRef,
} from "@/lib/organizations";

import { pathnamesOfGroup, releaseBlobs } from "./attachment-files";
import { UserError } from "./errors";
import {
  groupFateInput,
  groupFatesInput,
  id as idInput,
  invitationInput,
  name,
  organizationRolesInput,
} from "./schemas";

/*
 * Organizations ("föreningar") and their memberships. See "Organizations" in
 * docs/data-model.md. Every function checks the current user's membership
 * and roles itself.
 */

/** One of the current user's organizations, with their roles in it. */
export type MyOrganization = {
  id: string;
  name: string;
  isCoach: boolean;
  isAdmin: boolean;
};

/** The organizations the current user is a member of, by name. */
export async function listMyOrganizations(): Promise<MyOrganization[]> {
  const user = await requireUser();
  return getDb()
    .select({
      id: organizations.id,
      name: organizations.name,
      isCoach: memberships.isCoach,
      isAdmin: memberships.isAdmin,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(eq(memberships.userId, user.id))
    .orderBy(asc(organizations.name), asc(organizations.createdAt));
}

/** A member as the organization page lists them. */
export type MemberEntry = {
  id: string;
  email: string;
  /** Known once the person has signed in. */
  name: string | null;
  userId: string | null;
  signedIn: boolean;
  isCoach: boolean;
  isAdmin: boolean;
};

/** A group of the organization that the current user can see. */
export type OrganizationGroup = {
  id: string;
  name: string;
  coachId: string | null;
  coachName: string | null;
};

export type OrganizationPage = {
  id: string;
  name: string;
  me: Membership;
  members: MemberEntry[];
  /** The groups the user can see: all of them for an admin. */
  groups: OrganizationGroup[];
};

/** The memberships of an organization, signed-in members by name first. */
async function loadMembers(organizationId: string): Promise<MemberEntry[]> {
  const rows = await getDb()
    .select({ membership: memberships, name: users.name, currentEmail: users.email })
    .from(memberships)
    .leftJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.organizationId, organizationId));
  return rows
    .map(({ membership: m, name: userName, currentEmail }) => ({
      id: m.id,
      email: currentEmail?.toLowerCase() ?? m.email,
      name: userName,
      userId: m.userId,
      signedIn: m.userId !== null,
      isCoach: m.isCoach,
      isAdmin: m.isAdmin,
    }))
    .sort(
      (a, b) =>
        Number(!a.signedIn) - Number(!b.signedIn) ||
        (a.name ?? a.email).localeCompare(b.name ?? b.email, "sv"),
    );
}

/**
 * The organization page: its members and the groups the user can see in it.
 * Members only; calls notFound() for everyone else.
 */
export async function getOrganization(organizationId: string): Promise<OrganizationPage> {
  const { user, membership } = await requireMembership(organizationId);
  const [[organization], members, accessible] = await Promise.all([
    getDb().select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
    loadMembers(organizationId),
    getAccessibleGroups(user.id),
  ]);
  const visible = accessible
    .filter((a) => a.group.organizationId === organizationId)
    .map((a) => ({
      id: a.group.id,
      name: a.group.name,
      coachId: a.group.ownerId,
      coachName: a.ownerName,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "sv"));
  return {
    id: organization.id,
    name: organization.name,
    me: membership,
    members,
    groups: visible,
  };
}

/** Creates an organization with the current user as its first member, coach and admin. */
export async function createOrganization(input: { name: unknown }): Promise<string> {
  const user = await requireUser();
  const organizationName = name.parse(input.name);
  const organizationId = crypto.randomUUID();
  const db = getDb();
  await db.batch([
    db.insert(organizations).values({ id: organizationId, name: organizationName, createdBy: user.id }),
    db.insert(memberships).values({
      organizationId,
      email: user.email.toLowerCase(),
      userId: user.id,
      isCoach: true,
      isAdmin: true,
      invitedBy: user.id,
    }),
  ]);
  return organizationId;
}

/** Renames an organization. Admins only. */
export async function renameOrganization(
  organizationId: string,
  input: { name: unknown },
): Promise<void> {
  await requireMembership(organizationId, "admin");
  const organizationName = name.parse(input.name);
  await getDb()
    .update(organizations)
    .set({ name: organizationName })
    .where(eq(organizations.id, organizationId));
}

/**
 * Invites the person with this email as a member with the given roles.
 * Admins only. If the address already belongs to a user the membership works
 * at once; otherwise it waits until they first sign in with it.
 */
export async function inviteMember(organizationId: string, input: unknown): Promise<void> {
  const { user } = await requireMembership(organizationId, "admin");
  const values = invitationInput.parse(input);
  const db = getDb();
  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(sql`lower(${users.email})`, values.email))
    .limit(1);
  const taken: SQL[] = [eq(memberships.email, values.email)];
  if (existingUser) {
    taken.push(eq(memberships.userId, existingUser.id));
  }
  const [already] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.organizationId, organizationId), or(...taken)))
    .limit(1);
  if (already) {
    throw new UserError("alreadyMember");
  }
  const inserted = await db
    .insert(memberships)
    .values({
      organizationId,
      email: values.email,
      userId: existingUser?.id ?? null,
      isCoach: values.isCoach,
      isAdmin: values.isAdmin,
      invitedBy: user.id,
    })
    .onConflictDoNothing()
    .returning({ id: memberships.id });
  if (inserted.length === 0) {
    throw new UserError("alreadyMember");
  }
}

/** Loads a membership by id, or calls notFound(). */
async function loadMembership(membershipId: unknown): Promise<Membership> {
  if (typeof membershipId !== "string" || !isUuid(membershipId)) {
    notFound();
  }
  const [row] = await getDb()
    .select()
    .from(memberships)
    .where(eq(memberships.id, membershipId))
    .limit(1);
  if (!row) {
    notFound();
  }
  return row;
}

/** The memberships of an organization, as the rules need them. */
async function memberRefs(organizationId: string): Promise<MemberRef[]> {
  return getDb()
    .select({
      id: memberships.id,
      email: memberships.email,
      userId: memberships.userId,
      isCoach: memberships.isCoach,
      isAdmin: memberships.isAdmin,
    })
    .from(memberships)
    .where(eq(memberships.organizationId, organizationId));
}

/**
 * SQL that is true while another signed-in admin than `membershipId` remains
 * in the organization. Guards the statements that could remove the last one,
 * so two admins stepping down at once cannot both succeed unnoticed.
 */
function anotherAdmin(organizationId: string, membershipId: string): SQL {
  const other = alias(memberships, "other_admin");
  return sql`exists (${getDb()
    .select({ one: sql`1` })
    .from(other)
    .where(
      and(
        eq(other.organizationId, organizationId),
        ne(other.id, membershipId),
        eq(other.isAdmin, true),
        isNotNull(other.userId),
      ),
    )})`;
}

/** Changes a member's roles. Admins only; the last admin keeps the admin role. */
export async function updateMemberRoles(membershipId: unknown, input: unknown): Promise<void> {
  const membership = await loadMembership(membershipId);
  await requireMembership(membership.organizationId, "admin");
  const roles = organizationRolesInput.parse(input);
  if (!keepsAnAdmin(await memberRefs(membership.organizationId), membership.id, roles)) {
    throw new UserError("lastAdmin");
  }
  const losesAdmin = membership.isAdmin && membership.userId !== null && !roles.isAdmin;
  const updated = await getDb()
    .update(memberships)
    .set(roles)
    .where(
      and(
        eq(memberships.id, membership.id),
        losesAdmin ? anotherAdmin(membership.organizationId, membership.id) : undefined,
      ),
    )
    .returning({ id: memberships.id });
  if (updated.length === 0) {
    throw new UserError("lastAdmin");
  }
}

/**
 * SQL for the shares on the organization's groups, their seasons and their
 * sessions.
 */
function sharesInOrganization(organizationId: string): SQL {
  const db = getDb();
  const groupIds = db
    .select({ id: groups.id })
    .from(groups)
    .where(eq(groups.organizationId, organizationId));
  const seasonIds = db
    .select({ id: seasons.id })
    .from(seasons)
    .innerJoin(groups, eq(groups.id, seasons.groupId))
    .where(eq(groups.organizationId, organizationId));
  const sessionIds = db
    .select({ id: sessions.id })
    .from(sessions)
    .innerJoin(seasons, eq(seasons.id, sessions.seasonId))
    .innerJoin(groups, eq(groups.id, seasons.groupId))
    .where(eq(groups.organizationId, organizationId));
  return or(
    inArray(shares.groupId, groupIds),
    inArray(shares.seasonId, seasonIds),
    inArray(shares.sessionId, sessionIds),
  )!;
}

/**
 * Ends a membership: the person's groups stay in the organization without a
 * coach, and every share they received on its groups is deleted. One
 * transaction. The membership row goes first, guarded so the last admin
 * cannot go; the other statements only run when it went.
 */
async function endMembership(membership: Membership): Promise<void> {
  const db = getDb();
  const organizationId = membership.organizationId;
  const guard =
    membership.isAdmin && membership.userId !== null
      ? anotherAdmin(organizationId, membership.id)
      : undefined;
  const gone = sql`not exists (${db
    .select({ one: sql`1` })
    .from(memberships)
    .where(eq(memberships.id, membership.id))})`;
  const recipient = membership.userId
    ? or(eq(shares.userId, membership.userId), eq(shares.email, membership.email))!
    : and(isNull(shares.userId), eq(shares.email, membership.email))!;
  const statements: BatchItem<"pg">[] = [
    db.delete(shares).where(and(recipient, sharesInOrganization(organizationId), gone)),
  ];
  if (membership.userId) {
    statements.push(
      db
        .update(groups)
        .set({ ownerId: null })
        .where(
          and(
            eq(groups.organizationId, organizationId),
            eq(groups.ownerId, membership.userId),
            gone,
          ),
        ),
    );
  }
  const [removed] = await db.batch([
    db
      .delete(memberships)
      .where(and(eq(memberships.id, membership.id), guard))
      .returning({ id: memberships.id }),
    ...statements,
  ]);
  if (removed.length === 0) {
    throw new UserError("lastAdmin");
  }
}

/** Removes a member, or an invitation that waits. Admins only; never the last admin. */
export async function removeMember(membershipId: unknown): Promise<void> {
  const membership = await loadMembership(membershipId);
  await requireMembership(membership.organizationId, "admin");
  if (!keepsAnAdmin(await memberRefs(membership.organizationId), membership.id, null)) {
    throw new UserError("lastAdmin");
  }
  await endMembership(membership);
}

/** The current user leaves the organization; the last admin cannot. */
export async function leaveOrganization(organizationId: string): Promise<void> {
  const { membership } = await requireMembership(organizationId);
  if (!keepsAnAdmin(await memberRefs(organizationId), membership.id, null)) {
    throw new UserError("lastAdmin");
  }
  await endMembership(membership);
}

/**
 * The members who can coach a group of the organization: signed in, with the
 * coach role, by name.
 */
export async function listCoaches(
  organizationId: string,
): Promise<{ userId: string; name: string }[]> {
  await requireMembership(organizationId, "admin");
  const rows = await getDb()
    .select({ userId: users.id, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.organizationId, organizationId), eq(memberships.isCoach, true)));
  return rows.sort((a, b) => a.name.localeCompare(b.name, "sv"));
}

/** A group of an organization, checked to exist, with the admin who manages it. */
async function requireOrganizationGroup(
  groupId: unknown,
): Promise<{ user: User; group: { id: string; ownerId: string | null; organizationId: string } }> {
  if (typeof groupId !== "string" || !isUuid(groupId)) {
    notFound();
  }
  const [group] = await getDb()
    .select({ id: groups.id, ownerId: groups.ownerId, organizationId: groups.organizationId })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (!group || group.organizationId === null) {
    notFound();
  }
  const { user } = await requireMembership(group.organizationId, "admin");
  return { user, group: { ...group, organizationId: group.organizationId } };
}

/**
 * Makes another member with the coach role the group's coach. Admins of the
 * group's organization only.
 */
export async function setGroupCoach(groupId: unknown, coachUserId: unknown): Promise<void> {
  const { group } = await requireOrganizationGroup(groupId);
  const coach = idInput.parse(coachUserId);
  const db = getDb();
  const isCoach = sql`exists (${db
    .select({ one: sql`1` })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, group.organizationId),
        eq(memberships.userId, coach),
        eq(memberships.isCoach, true),
      ),
    )})`;
  const updated = await db
    .update(groups)
    .set({ ownerId: coach })
    .where(and(eq(groups.id, group.id), eq(groups.organizationId, group.organizationId), isCoach))
    .returning({ id: groups.id });
  if (updated.length === 0) {
    throw new UserError("notACoach");
  }
}

/** Deletes groups and then the stored files nothing refers to any more. */
async function deleteGroupsAndFiles(
  groupIds: string[],
  extra: BatchItem<"pg">[] = [],
): Promise<void> {
  const db = getDb();
  const files = (await Promise.all(groupIds.map(pathnamesOfGroup))).flat();
  const statements: BatchItem<"pg">[] = [];
  if (groupIds.length > 0) {
    statements.push(db.delete(groups).where(inArray(groups.id, groupIds)));
  }
  statements.push(...extra);
  const [first, ...rest] = statements;
  if (first) {
    await db.batch([first, ...rest]);
  }
  // Attachments went by cascade; delete the stored files nothing refers to now.
  await releaseBlobs(files);
}

/**
 * Removes a group from its organization: deletes it, or gives it to its
 * coach as a personal group (only when it has one). Admins only.
 */
export async function removeGroupFromOrganization(groupId: unknown, fate: unknown): Promise<void> {
  const { group } = await requireOrganizationGroup(groupId);
  const choice: GroupFate = groupFateInput.parse(fate);
  if (choice === "delete") {
    await deleteGroupsAndFiles([group.id]);
    return;
  }
  const updated = await getDb()
    .update(groups)
    .set({ organizationId: null })
    .where(
      and(
        eq(groups.id, group.id),
        eq(groups.organizationId, group.organizationId),
        isNotNull(groups.ownerId),
      ),
    )
    .returning({ id: groups.id });
  if (updated.length === 0) {
    throw new UserError("groupHasNoCoach");
  }
}

/** A group as the delete dialog lists it, with whether it can be given away. */
export type GroupToSettle = { id: string; name: string; coachName: string | null };

/** Every group of the organization, for the choice made when deleting it. Admins only. */
export async function listGroupsToSettle(organizationId: string): Promise<GroupToSettle[]> {
  await requireMembership(organizationId, "admin");
  const rows = await getDb()
    .select({ id: groups.id, name: groups.name, coachName: users.name })
    .from(groups)
    .leftJoin(users, eq(users.id, groups.ownerId))
    .where(eq(groups.organizationId, organizationId));
  return rows.sort((a, b) => a.name.localeCompare(b.name, "sv"));
}

/**
 * Deletes the organization. `fates` says, for every one of its groups,
 * whether it is deleted or given to its coach. Admins only. Its memberships
 * go with it.
 */
export async function deleteOrganization(organizationId: string, fates: unknown): Promise<void> {
  await requireMembership(organizationId, "admin");
  const choices = groupFatesInput.parse(fates);
  const db = getDb();
  const current = await db
    .select({ id: groups.id, ownerId: groups.ownerId })
    .from(groups)
    .where(eq(groups.organizationId, organizationId));
  const problem = checkGroupFates(current, choices);
  if (problem) {
    throw new UserError(problem);
  }
  const given = current.filter((g) => choices[g.id] === "give").map((g) => g.id);
  const deleted = current.filter((g) => choices[g.id] === "delete").map((g) => g.id);
  const extra: BatchItem<"pg">[] = [];
  if (given.length > 0) {
    extra.push(
      db
        .update(groups)
        .set({ organizationId: null })
        .where(and(inArray(groups.id, given), isNotNull(groups.ownerId))),
    );
  }
  // A group added meanwhile still points at the organization, and the
  // foreign key then stops the delete, so nothing is lost unseen.
  extra.push(db.delete(organizations).where(eq(organizations.id, organizationId)));
  try {
    await deleteGroupsAndFiles(deleted, extra);
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw new UserError("organizationChanged");
    }
    throw error;
  }
}

function isForeignKeyViolation(error: unknown): boolean {
  for (let e: unknown = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23503") {
      return true;
    }
  }
  return false;
}

// --- Sharing within an organization ------------------------------------------

/**
 * True when a share to `email` may be made on a group of the organization:
 * only its members, invited people who have not signed in included.
 */
export async function mayShareInOrganization(
  organizationId: string,
  recipient: { email: string; userId: string | null },
): Promise<boolean> {
  return (await memberCheck(organizationId))(recipient);
}

/** Loads the organization's members once and returns a check for share recipients. */
async function memberCheck(
  organizationId: string,
): Promise<(recipient: { email: string; userId: string | null }) => boolean> {
  const rows = await getDb()
    .select({ email: memberships.email, userId: memberships.userId, current: users.email })
    .from(memberships)
    .leftJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.organizationId, organizationId));
  const current = new Map(
    rows.flatMap((r) => (r.userId && r.current ? [[r.userId, r.current] as const] : [])),
  );
  return (recipient) => isMemberRecipient(recipient, rows, current);
}

// --- Moving a personal group in ----------------------------------------------

/** A share that would be deleted when a group moves into an organization. */
export type ShareToDrop = {
  id: string;
  email: string;
  name: string | null;
  /** What it is on: the group, one of its seasons, or a session. */
  on: { kind: "group" } | { kind: "season"; name: string } | { kind: "session"; date: string; season: string };
};

/** The organizations the current user can move their personal groups into (coach role). */
export async function listMoveTargets(): Promise<{ id: string; name: string }[]> {
  const mine = await listMyOrganizations();
  return mine.filter((o) => o.isCoach).map(({ id, name: orgName }) => ({ id, name: orgName }));
}

/** A personal group and the organization it may move into. */
type Move = { user: User; groupId: string; organizationId: string };

/**
 * Checks that the current user owns the personal group and is a coach in the
 * organization. Calls notFound() otherwise.
 */
async function requireMovable(groupId: unknown, organizationId: unknown): Promise<Move> {
  if (
    typeof groupId !== "string" ||
    !isUuid(groupId) ||
    typeof organizationId !== "string" ||
    !isUuid(organizationId)
  ) {
    notFound();
  }
  const { user } = await requireMembership(organizationId, "coach");
  const [group] = await getDb()
    .select({ ownerId: groups.ownerId, organizationId: groups.organizationId })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (!group || group.ownerId !== user.id || group.organizationId !== null) {
    notFound();
  }
  return { user, groupId, organizationId };
}

/**
 * The shares on the group, its seasons and sessions to people who are not
 * members of the organization: those moving the group in would delete.
 */
export async function previewMoveToOrganization(
  groupId: unknown,
  organizationId: unknown,
): Promise<ShareToDrop[]> {
  return sharesToDrop(await requireMovable(groupId, organizationId));
}

async function sharesToDrop({ groupId, organizationId }: Move): Promise<ShareToDrop[]> {
  const shareSeason = alias(seasons, "share_season");
  const shareSession = alias(sessions, "share_session");
  const sessionSeason = alias(seasons, "session_season");
  const [rows, isMember] = await Promise.all([
    getDb()
      .select({
        share: shares,
        name: users.name,
        seasonName: shareSeason.name,
        sessionDate: shareSession.date,
        sessionSeasonName: sessionSeason.name,
      })
      .from(shares)
      .leftJoin(users, eq(users.id, shares.userId))
      .leftJoin(shareSeason, eq(shareSeason.id, shares.seasonId))
      .leftJoin(shareSession, eq(shareSession.id, shares.sessionId))
      .leftJoin(sessionSeason, eq(sessionSeason.id, shareSession.seasonId))
      .where(
        or(
          eq(shares.groupId, groupId),
          eq(shareSeason.groupId, groupId),
          eq(sessionSeason.groupId, groupId),
        ),
      )
      .orderBy(asc(shares.email), asc(shares.createdAt)),
    memberCheck(organizationId),
  ]);
  return rows
    .filter((r) => !isMember({ email: r.share.email, userId: r.share.userId }))
    .map((r) => ({
      id: r.share.id,
      email: r.share.email,
      name: r.name,
      on: r.share.groupId
        ? { kind: "group" as const }
        : r.share.seasonId
          ? { kind: "season" as const, name: r.seasonName ?? "" }
          : {
              kind: "session" as const,
              date: r.sessionDate ?? "",
              season: r.sessionSeasonName ?? "",
            },
    }));
}

/**
 * Moves the current user's personal group into the organization, where they
 * become its coach, deleting the shares to people who are not members.
 * `confirmedShareIds` are the shares the user was shown; if they no longer
 * match, nothing changes and the user is asked to look again.
 */
export async function moveGroupToOrganization(
  groupId: unknown,
  organizationId: unknown,
  confirmedShareIds: unknown,
): Promise<void> {
  const move = await requireMovable(groupId, organizationId);
  const confirmed = Array.isArray(confirmedShareIds)
    ? confirmedShareIds.filter((v): v is string => typeof v === "string")
    : [];
  const dropIds = (await sharesToDrop(move)).map((s) => s.id);
  if (!sameIds(dropIds, confirmed)) {
    throw new UserError("sharesChanged");
  }
  const db = getDb();
  const update = db
    .update(groups)
    .set({ organizationId: move.organizationId })
    .where(
      and(
        eq(groups.id, move.groupId),
        eq(groups.ownerId, move.user.id),
        isNull(groups.organizationId),
      ),
    )
    .returning({ id: groups.id });
  if (dropIds.length === 0) {
    const moved = await update;
    if (moved.length === 0) {
      notFound();
    }
    return;
  }
  // The shares go only if the group did move, in the same transaction.
  const movedNow = sql`exists (${db
    .select({ one: sql`1` })
    .from(groups)
    .where(and(eq(groups.id, move.groupId), eq(groups.organizationId, move.organizationId)))})`;
  const [moved] = await db.batch([
    update,
    db.delete(shares).where(and(inArray(shares.id, dropIds), movedNow)),
  ]);
  if (moved.length === 0) {
    notFound();
  }
}
