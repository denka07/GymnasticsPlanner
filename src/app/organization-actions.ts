"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";

import type { ActionResult } from "@/lib/action-result";
import { UserError } from "@/lib/data/errors";
import { createGroup } from "@/lib/data/groups";
import {
  createOrganization,
  deleteOrganization,
  inviteMember,
  leaveOrganization,
  listGroupsToSettle,
  moveGroupToOrganization,
  previewMoveToOrganization,
  removeGroupFromOrganization,
  removeMember,
  renameOrganization,
  setGroupCoach,
  updateMemberRoles,
  type GroupToSettle,
  type ShareToDrop,
} from "@/lib/data/organizations";
import { errorKey } from "@/lib/data/schemas";

/*
 * Thin wrappers around src/lib/data/organizations.ts. Every data function
 * checks the current user's membership and roles itself; these only turn
 * errors the person can fix into a result the form can show, and refresh or
 * redirect afterwards.
 */

async function attempt<T>(work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof ZodError) {
      return { ok: false, error: errorKey(error) };
    }
    if (error instanceof UserError) {
      return { ok: false, error: error.key };
    }
    // notFound() and redirect() are thrown too; let Next.js handle them.
    throw error;
  }
}

async function run(work: () => Promise<void>): Promise<ActionResult> {
  const result = await attempt(work);
  if (!result.ok) {
    return result;
  }
  refresh();
  return { ok: true };
}

export async function createOrganizationAction(name: string): Promise<ActionResult> {
  const result = await attempt(() => createOrganization({ name }));
  if (result.ok) {
    redirect(`/organizations/${result.value}`);
  }
  return result;
}

export async function renameOrganizationAction(
  organizationId: string,
  name: string,
): Promise<ActionResult> {
  return run(() => renameOrganization(organizationId, { name }));
}

export async function inviteMemberAction(
  organizationId: string,
  input: unknown,
): Promise<ActionResult> {
  return run(() => inviteMember(organizationId, input));
}

export async function updateMemberRolesAction(
  membershipId: string,
  roles: unknown,
): Promise<ActionResult> {
  return run(() => updateMemberRoles(membershipId, roles));
}

export async function removeMemberAction(membershipId: string): Promise<ActionResult> {
  return run(() => removeMember(membershipId));
}

/** Leaves the organization; on success goes to the start page. */
export async function leaveOrganizationAction(organizationId: string): Promise<ActionResult> {
  const result = await attempt(() => leaveOrganization(organizationId));
  if (result.ok) {
    redirect("/");
  }
  return result;
}

/** Creates a group in the organization, with the current user as its coach, and opens it. */
export async function createOrganizationGroupAction(
  organizationId: string,
  name: string,
): Promise<ActionResult> {
  const result = await attempt(() => createGroup({ name, organizationId }));
  if (result.ok) {
    redirect(`/groups/${result.value}`);
  }
  return result;
}

export async function listGroupsToSettleAction(
  organizationId: string,
): Promise<{ ok: true; value: GroupToSettle[] } | { ok: false; error: string }> {
  return attempt(() => listGroupsToSettle(organizationId));
}

/** Deletes the organization, settling each group as chosen; on success goes to the start page. */
export async function deleteOrganizationAction(
  organizationId: string,
  fates: unknown,
): Promise<ActionResult> {
  const result = await attempt(() => deleteOrganization(organizationId, fates));
  if (result.ok) {
    redirect("/");
  }
  return result;
}

export async function setGroupCoachAction(groupId: string, coachUserId: string): Promise<ActionResult> {
  return run(() => setGroupCoach(groupId, coachUserId));
}

/**
 * Removes a group from its organization. Deleted, it is gone and the user
 * goes to the organization; given to its coach, the page is refreshed.
 */
export async function removeGroupFromOrganizationAction(
  groupId: string,
  organizationId: string,
  fate: string,
): Promise<ActionResult> {
  const result = await attempt(() => removeGroupFromOrganization(groupId, fate));
  if (!result.ok) {
    return result;
  }
  if (fate === "delete") {
    redirect(`/organizations/${organizationId}`);
  }
  refresh();
  return { ok: true };
}

export async function previewMoveToOrganizationAction(
  groupId: string,
  organizationId: string,
): Promise<{ ok: true; value: ShareToDrop[] } | { ok: false; error: string }> {
  return attempt(() => previewMoveToOrganization(groupId, organizationId));
}

export async function moveGroupToOrganizationAction(
  groupId: string,
  organizationId: string,
  confirmedShareIds: string[],
): Promise<ActionResult> {
  return run(() => moveGroupToOrganization(groupId, organizationId, confirmedShareIds));
}
