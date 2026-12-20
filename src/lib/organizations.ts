/**
 * Pure rules for organizations ("föreningar"). See "Organizations" in
 * docs/data-model.md. The server loads what these need and enforces them.
 */

/** The roles of a membership; at least one is set. */
export type Roles = { isCoach: boolean; isAdmin: boolean };

/** A membership as the rules see it. `userId` is null until the person signs in. */
export type MemberRef = {
  id: string;
  email: string;
  userId: string | null;
  isCoach: boolean;
  isAdmin: boolean;
};

/** Where a group belongs, as the access rules see it. */
export type GroupOwnership = { ownerId: string | null; organizationId: string | null };

/** The organizations a user is a member of, and those they are an admin of. */
export type OrganizationRoles = {
  memberOf: ReadonlySet<string>;
  adminOf: ReadonlySet<string>;
};

/**
 * True when the user has the owner's rights on the group: the owner of a
 * personal group, or for a group in an organization its coach and every
 * admin of that organization. A coach who is no longer a member has none,
 * even if the group still names them.
 */
export function ownsGroup(group: GroupOwnership, userId: string, roles: OrganizationRoles): boolean {
  if (group.organizationId === null) {
    return group.ownerId !== null && group.ownerId === userId;
  }
  return (
    roles.adminOf.has(group.organizationId) ||
    (group.ownerId === userId && roles.memberOf.has(group.organizationId))
  );
}

/**
 * True when a share the user received on a group counts: always for a
 * personal group, and for a group in an organization only while the user is
 * a member of it.
 */
export function shareCounts(
  organizationId: string | null,
  memberOf: ReadonlySet<string>,
): boolean {
  return organizationId === null || memberOf.has(organizationId);
}

/** True when the roles hold at least one role. */
export function hasARole(roles: Roles): boolean {
  return roles.isCoach || roles.isAdmin;
}

/**
 * Admins who keep the organization managed: only those who have signed in
 * count, since an invitation may never be taken up.
 */
function activeAdmins(members: readonly MemberRef[]): MemberRef[] {
  return members.filter((m) => m.isAdmin && m.userId !== null);
}

/**
 * True when the organization would still have a signed-in admin after the
 * membership `membershipId` is removed (`roles` null) or given `roles`.
 */
export function keepsAnAdmin(
  members: readonly MemberRef[],
  membershipId: string,
  roles: Roles | null,
): boolean {
  const after = members.flatMap((m) => {
    if (m.id !== membershipId) {
      return [m];
    }
    return roles === null ? [] : [{ ...m, ...roles }];
  });
  // An organization that has no signed-in admin already is not made worse
  // by a change to someone who is not one.
  const before = activeAdmins(members).length;
  return activeAdmins(after).length > 0 || before === 0;
}

/**
 * True when a share made out to `email` (with `userId` once known) goes to a
 * member of the organization, invited people who have not signed in included.
 * `userEmails` gives the current email of each member who has signed in, since
 * it may differ from the address they were invited with.
 */
export function isMemberRecipient(
  recipient: { email: string; userId: string | null },
  members: readonly Pick<MemberRef, "email" | "userId">[],
  userEmails: ReadonlyMap<string, string> = new Map(),
): boolean {
  const email = recipient.email.toLowerCase();
  return members.some(
    (m) =>
      m.email === email ||
      (m.userId !== null &&
        (m.userId === recipient.userId || userEmails.get(m.userId)?.toLowerCase() === email)),
  );
}

/** What happens to a group when it leaves its organization. */
export type GroupFate = "delete" | "give";

/**
 * Checks the choice per group made when deleting an organization: every
 * group gets exactly one, and "give" only when the group has a coach to get
 * it. Returns an `Errors` key, or null when the choices are complete.
 */
export function checkGroupFates(
  groups: readonly { id: string; ownerId: string | null }[],
  fates: Readonly<Record<string, GroupFate>>,
): string | null {
  const ids = new Set(groups.map((g) => g.id));
  if (Object.keys(fates).some((id) => !ids.has(id))) {
    return "organizationChanged";
  }
  for (const group of groups) {
    const fate = fates[group.id];
    if (fate === undefined) {
      return "organizationChanged";
    }
    if (fate === "give" && group.ownerId === null) {
      return "groupHasNoCoach";
    }
  }
  return null;
}

/** True when both lists hold the same ids, in any order. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
}
