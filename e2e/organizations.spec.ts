import { and, eq } from "drizzle-orm";

import { db, devEmail, schema } from "./support/db";
import { expect, hydrated, openWith, test } from "./support/fixtures";

test.describe("Organizations", () => {
  test("create an organization, invite a coach, share a group only with members, remove the member", async ({
    coach,
    helper,
    prefix,
  }) => {
    const organizationName = `${prefix} Volt`;
    const groupName = `${prefix} Trupp A`;
    const helperEmail = devEmail("helper");

    // The coach creates the organization and becomes its coach and admin.
    await coach.goto("/");
    const create = coach.getByRole("dialog", { name: "Ny förening" });
    await openWith(coach.getByRole("button", { name: "Ny förening" }), create);
    await create.getByLabel("Föreningens namn").fill(organizationName);
    await create.getByRole("button", { name: "Skapa" }).click();
    await expect(coach.getByRole("heading", { level: 1, name: organizationName })).toBeVisible();
    await expect(coach.getByRole("button", { name: "Ta bort förening" })).toBeVisible();

    // The last admin cannot leave.
    const leave = coach.getByRole("alertdialog", { name: `Lämna ${organizationName}?` });
    await openWith(coach.getByRole("button", { name: "Lämna föreningen" }), leave);
    await leave.getByRole("button", { name: "Lämna", exact: true }).click();
    await expect(leave.getByRole("alert")).toContainText("minst en administratör");
    await leave.getByRole("button", { name: "Avbryt" }).click();

    // The helper is invited as a coach; they have signed in before, so it works at once.
    const email = await hydrated(coach.getByLabel("Bjud in en person"));
    await email.fill(helperEmail);
    await coach.getByRole("button", { name: "Bjud in" }).click();
    await expect(coach.getByRole("button", { name: "Ta bort Dev Helper ur föreningen" })).toBeVisible();

    // A group created in the organization has its creator as coach.
    const newGroup = coach.getByRole("dialog", { name: `Ny grupp i ${organizationName}` });
    await openWith(coach.getByRole("button", { name: "Ny grupp" }), newGroup);
    await newGroup.getByLabel("Gruppnamn").fill(groupName);
    await newGroup.getByRole("button", { name: "Skapa" }).click();
    await expect(coach.getByRole("heading", { level: 1, name: groupName })).toBeVisible();
    await expect(coach.getByText(`Grupp i ${organizationName} · Tränare: Dev Coach`)).toBeVisible();

    // It is shared only with members of the organization.
    const share = coach.getByRole("dialog", { name: `Dela ${groupName}` });
    await openWith(coach.getByRole("button", { name: "Dela" }), share);
    await share.getByLabel("Lägg till en person").fill("stranger@example.test");
    await share.getByRole("button", { name: "Dela", exact: true }).click();
    await expect(share.getByRole("alert")).toContainText("bara delas med föreningens medlemmar");
    await share.getByLabel("Lägg till en person").fill(helperEmail);
    await share.getByRole("button", { name: "Dela", exact: true }).click();
    await expect(share.getByRole("combobox", { name: `Behörighet för ${helperEmail}` })).toBeVisible();
    await share.getByRole("button", { name: "Stäng" }).first().click();

    // The helper sees the organization on the start page, with the shared group in it.
    await helper.goto("/");
    const section = helper.getByRole("region", { name: organizationName });
    await expect(section.getByRole("link", { name: groupName })).toBeVisible();
    await expect(section.getByText("Tränare: Dev Coach")).toBeVisible();

    // Removed from the organization, the helper loses the share too.
    await coach.getByRole("link", { name: organizationName }).click();
    await expect(coach.getByRole("heading", { level: 1, name: organizationName })).toBeVisible();
    const remove = coach.getByRole("alertdialog", { name: "Ta bort Dev Helper ur föreningen?" });
    await openWith(coach.getByRole("button", { name: "Ta bort Dev Helper ur föreningen" }), remove);
    await remove.getByRole("button", { name: "Ta bort", exact: true }).click();
    await expect(coach.getByText(helperEmail)).toHaveCount(0);

    const [group] = await db()
      .select({ id: schema.groups.id })
      .from(schema.groups)
      .where(eq(schema.groups.name, groupName));
    const left = await db()
      .select({ id: schema.shares.id })
      .from(schema.shares)
      .where(and(eq(schema.shares.groupId, group.id), eq(schema.shares.email, helperEmail)));
    expect(left).toHaveLength(0);

    await helper.goto("/");
    await expect(helper.getByRole("link", { name: groupName })).toHaveCount(0);
    await expect(helper.getByRole("region", { name: organizationName })).toHaveCount(0);
  });
});
