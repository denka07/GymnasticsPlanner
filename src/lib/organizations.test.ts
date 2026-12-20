import { describe, expect, it } from "vitest";

import {
  checkGroupFates,
  hasARole,
  isMemberRecipient,
  keepsAnAdmin,
  ownsGroup,
  sameIds,
  shareCounts,
  type MemberRef,
} from "./organizations";

describe("ownsGroup", () => {
  const none = { memberOf: new Set<string>(), adminOf: new Set<string>() };
  const member = { memberOf: new Set(["org"]), adminOf: new Set<string>() };
  const admin = { memberOf: new Set(["org"]), adminOf: new Set(["org"]) };
  const adminElsewhere = { memberOf: new Set(["other-org"]), adminOf: new Set(["other-org"]) };

  it("gives the owner of a personal group the owner's rights", () => {
    expect(ownsGroup({ ownerId: "me", organizationId: null }, "me", none)).toBe(true);
    expect(ownsGroup({ ownerId: "other", organizationId: null }, "me", none)).toBe(false);
  });

  it("gives them to the coach of a group in an organization while a member", () => {
    expect(ownsGroup({ ownerId: "me", organizationId: "org" }, "me", member)).toBe(true);
  });

  it("does not give them to a coach who is no longer a member", () => {
    expect(ownsGroup({ ownerId: "me", organizationId: "org" }, "me", none)).toBe(false);
    expect(ownsGroup({ ownerId: "me", organizationId: "org" }, "me", adminElsewhere)).toBe(false);
  });

  it("gives them to every admin of the group's organization", () => {
    expect(ownsGroup({ ownerId: "coach", organizationId: "org" }, "me", admin)).toBe(true);
    expect(ownsGroup({ ownerId: null, organizationId: "org" }, "me", admin)).toBe(true);
  });

  it("does not give them to admins of another organization", () => {
    expect(ownsGroup({ ownerId: "coach", organizationId: "org" }, "me", adminElsewhere)).toBe(false);
    expect(ownsGroup({ ownerId: "someone", organizationId: null }, "me", adminElsewhere)).toBe(false);
  });

  it("gives nobody them through a missing coach", () => {
    expect(ownsGroup({ ownerId: null, organizationId: "org" }, "me", member)).toBe(false);
  });
});

describe("shareCounts", () => {
  it("always counts a share on a personal group", () => {
    expect(shareCounts(null, new Set())).toBe(true);
  });

  it("counts a share on a group in an organization only for its members", () => {
    expect(shareCounts("org", new Set(["org"]))).toBe(true);
    expect(shareCounts("org", new Set(["other-org"]))).toBe(false);
    expect(shareCounts("org", new Set())).toBe(false);
  });
});

describe("hasARole", () => {
  it("needs coach, admin or both", () => {
    expect(hasARole({ isCoach: true, isAdmin: false })).toBe(true);
    expect(hasARole({ isCoach: false, isAdmin: true })).toBe(true);
    expect(hasARole({ isCoach: true, isAdmin: true })).toBe(true);
    expect(hasARole({ isCoach: false, isAdmin: false })).toBe(false);
  });
});

function member(id: string, roles: Partial<MemberRef> = {}): MemberRef {
  return { id, email: `${id}@example.com`, userId: `u-${id}`, isCoach: true, isAdmin: false, ...roles };
}

describe("keepsAnAdmin", () => {
  const admin = member("a", { isAdmin: true });
  const coach = member("c");

  it("protects the last admin from leaving, removal and losing the role", () => {
    const members = [admin, coach];
    expect(keepsAnAdmin(members, "a", null)).toBe(false);
    expect(keepsAnAdmin(members, "a", { isCoach: true, isAdmin: false })).toBe(false);
  });

  it("lets an admin go when another admin stays", () => {
    const members = [admin, coach, member("b", { isAdmin: true })];
    expect(keepsAnAdmin(members, "a", null)).toBe(true);
    expect(keepsAnAdmin(members, "a", { isCoach: true, isAdmin: false })).toBe(true);
  });

  it("does not count an invited admin who has not signed in", () => {
    const members = [admin, member("p", { isAdmin: true, userId: null })];
    expect(keepsAnAdmin(members, "a", null)).toBe(false);
  });

  it("lets a waiting admin invitation be removed", () => {
    const members = [admin, member("p", { isAdmin: true, userId: null })];
    expect(keepsAnAdmin(members, "p", null)).toBe(true);
  });

  it("lets other members change freely", () => {
    const members = [admin, coach];
    expect(keepsAnAdmin(members, "c", null)).toBe(true);
    expect(keepsAnAdmin(members, "c", { isCoach: true, isAdmin: true })).toBe(true);
    expect(keepsAnAdmin(members, "a", { isCoach: false, isAdmin: true })).toBe(true);
  });
});

describe("isMemberRecipient", () => {
  const members = [
    { email: "anna@example.com", userId: "u-anna" },
    { email: "pending@example.com", userId: null },
  ];

  it("accepts members and invited people who have not signed in", () => {
    expect(isMemberRecipient({ email: "anna@example.com", userId: null }, members)).toBe(true);
    expect(isMemberRecipient({ email: "Pending@Example.com", userId: null }, members)).toBe(true);
  });

  it("accepts a member by user even under another address", () => {
    expect(isMemberRecipient({ email: "old@example.com", userId: "u-anna" }, members)).toBe(true);
    const current = new Map([["u-anna", "anna.new@example.com"]]);
    expect(isMemberRecipient({ email: "anna.new@example.com", userId: null }, members, current)).toBe(true);
  });

  it("refuses everyone else", () => {
    expect(isMemberRecipient({ email: "stranger@example.com", userId: null }, members)).toBe(false);
    expect(isMemberRecipient({ email: "stranger@example.com", userId: "u-x" }, members)).toBe(false);
  });
});

describe("checkGroupFates", () => {
  const groups = [
    { id: "g1", ownerId: "coach" },
    { id: "g2", ownerId: null },
  ];

  it("accepts one choice per group", () => {
    expect(checkGroupFates(groups, { g1: "give", g2: "delete" })).toBeNull();
    expect(checkGroupFates(groups, { g1: "delete", g2: "delete" })).toBeNull();
    expect(checkGroupFates([], {})).toBeNull();
  });

  it("refuses to give away a group without a coach", () => {
    expect(checkGroupFates(groups, { g1: "give", g2: "give" })).toBe("groupHasNoCoach");
  });

  it("refuses choices that do not match the groups", () => {
    expect(checkGroupFates(groups, { g1: "give" })).toBe("organizationChanged");
    expect(checkGroupFates(groups, { g1: "give", g2: "delete", g3: "delete" })).toBe(
      "organizationChanged",
    );
  });
});

describe("sameIds", () => {
  it("compares as sets", () => {
    expect(sameIds(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameIds([], [])).toBe(true);
    expect(sameIds(["a"], ["a", "b"])).toBe(false);
    expect(sameIds(["a", "c"], ["a", "b"])).toBe(false);
  });
});
