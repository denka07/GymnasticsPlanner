import { describe, expect, it } from "vitest";

import {
  errorKey,
  groupChoicesInput,
  groupFatesInput,
  invitationInput,
  organizationRolesInput,
  organizationSeasonInput,
} from "./schemas";

describe("organizationRolesInput", () => {
  it("accepts coach, admin or both", () => {
    expect(organizationRolesInput.parse({ isCoach: true, isAdmin: false })).toEqual({
      isCoach: true,
      isAdmin: false,
    });
    expect(organizationRolesInput.safeParse({ isCoach: true, isAdmin: true }).success).toBe(true);
  });

  it("needs at least one role", () => {
    const result = organizationRolesInput.safeParse({ isCoach: false, isAdmin: false });
    expect(result.success).toBe(false);
    expect(errorKey(result.error!)).toBe("roleRequired");
  });
});

describe("invitationInput", () => {
  it("trims and lower-cases the email", () => {
    expect(
      invitationInput.parse({ email: " Coach@Example.TEST ", isCoach: true, isAdmin: false }),
    ).toEqual({ email: "coach@example.test", isCoach: true, isAdmin: false });
  });

  it("rejects an invalid email and missing roles", () => {
    const bad = invitationInput.safeParse({ email: "coach", isCoach: true, isAdmin: false });
    expect(errorKey(bad.error!)).toBe("emailInvalid");
    const none = invitationInput.safeParse({ email: "a@b.se", isCoach: false, isAdmin: false });
    expect(errorKey(none.error!)).toBe("roleRequired");
  });
});

describe("groupFatesInput", () => {
  const groupId = "6f1c2f0e-8d4b-4c4f-9a57-2f1d4f3c9b10";

  it("maps group ids to delete or give", () => {
    expect(groupFatesInput.parse({ [groupId]: "give" })).toEqual({ [groupId]: "give" });
  });

  it("rejects other choices and malformed ids", () => {
    expect(groupFatesInput.safeParse({ [groupId]: "keep" }).success).toBe(false);
    expect(groupFatesInput.safeParse({ "not-an-id": "delete" }).success).toBe(false);
  });
});

describe("organizationSeasonInput", () => {
  it("turns the weeks into Mondays", () => {
    expect(
      organizationSeasonInput.parse({
        name: " 2026 HT ",
        firstWeek: { year: 2026, week: 34 },
        lastWeek: { year: 2026, week: 50 },
      }),
    ).toEqual({ name: "2026 HT", firstWeek: "2026-08-17", lastWeek: "2026-12-07" });
  });

  it("refuses weeks in the wrong order", () => {
    const result = organizationSeasonInput.safeParse({
      name: "2026 HT",
      firstWeek: { year: 2026, week: 50 },
      lastWeek: { year: 2026, week: 34 },
    });
    expect(result.success).toBe(false);
    expect(errorKey(result.error!)).toBe("weekOrder");
  });
});

describe("groupChoicesInput", () => {
  const groupId = "6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const seasonId = "7f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

  it("accepts linking and creating", () => {
    expect(
      groupChoicesInput.parse([
        { groupId, action: "link", seasonId },
        { groupId, action: "create" },
      ]),
    ).toHaveLength(2);
  });

  it("needs a season to link", () => {
    expect(groupChoicesInput.safeParse([{ groupId, action: "link" }]).success).toBe(false);
    expect(groupChoicesInput.safeParse([{ groupId, action: "skip" }]).success).toBe(false);
  });
});
