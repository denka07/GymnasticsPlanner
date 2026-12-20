import { eq } from "drizzle-orm";

import { weekdayDate } from "../src/lib/weeks";

import { db, devEmail, devUserId, schema } from "./support/db";
import { expect, openWith, test } from "./support/fixtures";
import { seedSeason } from "./support/seed";

test.describe("Organization events", () => {
  test("an admin creates an organization event; the groups' seasons show it read-only, to help coaches too", async ({
    coach,
    helper,
    prefix,
  }) => {
    // Trupp A belongs to an organization the coach is admin of. Its season
    // (2031 weeks 34–39) is shared with the helper, a member with only the
    // coach role. A season's own event and the organization event share week 35.
    const organizationName = `${prefix} Volt`;
    const season = await seedSeason({
      prefix,
      groupSuffix: "Trupp A",
      start: { year: 2031, week: 34 },
      weekCount: 6,
      weekdays: [1],
      events: [{ name: `${prefix} Egen`, type: "competition", week: 1, weekday: 6 }],
    });
    const coachId = await devUserId("coach");
    const helperId = await devUserId("helper");
    const organizationId = crypto.randomUUID();
    const disciplineId = crypto.randomUUID();
    const d = db();
    await d.batch([
      d.insert(schema.organizations).values({ id: organizationId, name: organizationName, createdBy: coachId }),
      d.insert(schema.memberships).values([
        {
          organizationId,
          email: devEmail("coach"),
          userId: coachId,
          isCoach: true,
          isAdmin: true,
          invitedBy: coachId,
        },
        {
          organizationId,
          email: devEmail("helper"),
          userId: helperId,
          isCoach: true,
          isAdmin: false,
          invitedBy: coachId,
        },
      ]),
      d.update(schema.groups).set({ organizationId }).where(eq(schema.groups.id, season.groupId)),
      d.insert(schema.shares).values({
        email: devEmail("helper"),
        userId: helperId,
        seasonId: season.seasonId,
        level: "view",
        createdBy: coachId,
      }),
      d.insert(schema.disciplines).values({ id: disciplineId, seasonId: season.seasonId, name: "Styrka", sortOrder: 0 }),
      d.insert(schema.focusItems).values({ disciplineId, name: `${prefix} Styrka`, sortOrder: 0 }),
    ]);

    // The admin creates the event, Tuesday to Thursday of week 35, on the organization page.
    const week = season.weeks[1];
    const eventName = `${prefix} Klubbläger`;
    await coach.goto(`/organizations/${organizationId}`);
    const events = coach.getByRole("region", { name: "Föreningens aktiviteter" });
    await expect(events.getByText("Föreningen har inga aktiviteter än.")).toBeVisible();
    const create = coach.getByRole("dialog", { name: "Ny aktivitet" });
    await openWith(events.getByRole("button", { name: `Ny aktivitet i ${organizationName}` }), create);
    await create.getByLabel("Namn").fill(eventName);
    await create.getByLabel("Typ").selectOption("camp");
    await create.getByLabel("Startdatum").fill(weekdayDate(week, 2));
    await create.getByLabel("Slutdatum").fill(weekdayDate(week, 4));
    await create.getByLabel("Beskrivning").fill("Samling 9.00 i klubblokalen");
    await create.getByRole("button", { name: "Skapa" }).click();
    await expect(create).toBeHidden();
    const entry = events.getByRole("listitem", { name: eventName });
    await expect(entry.getByText("Läger", { exact: true })).toBeVisible();
    await expect(entry.getByText("Samling 9.00 i klubblokalen")).toBeVisible();

    // The week page shows it beside the season's own event, read-only, with a
    // link back to the organization for the admin.
    await coach.goto(`/seasons/${season.seasonId}/weeks/${week}`);
    const weekEvents = coach.getByRole("region", { name: "Aktiviteter i veckan" });
    const card = weekEvents.getByRole("listitem").filter({ has: coach.getByRole("heading", { name: eventName }) });
    await expect(card.getByText(`Föreningsaktivitet · ${organizationName}`)).toBeVisible();
    await expect(card.getByText("Samling 9.00 i klubblokalen")).toBeVisible();
    await expect(card.getByRole("textbox")).toHaveCount(0);
    // Sorted together by start date: the organization's Tuesday before the season's Saturday.
    await expect(weekEvents.getByRole("heading", { level: 3 })).toHaveText([eventName, `${prefix} Egen`]);
    const own = weekEvents.getByRole("listitem").filter({ has: coach.getByRole("heading", { name: `${prefix} Egen` }) });
    await expect(own.getByRole("textbox", { name: "Beskrivning" })).toBeVisible();
    await expect(
      weekEvents.getByRole("link", { name: `Ändra föreningens aktiviteter på sidan för ${organizationName}` }),
    ).toHaveAttribute("href", `/organizations/${organizationId}#organization-events-heading`);

    // The season plan shows it as the organization's, not as a button to edit it.
    await coach.goto(`/seasons/${season.seasonId}`);
    await expect(coach.getByRole("img", { name: new RegExp(`^${eventName} \\(Läger\\).*föreningsaktivitet i ${organizationName}$`) })).toBeVisible();
    await expect(coach.getByRole("button", { name: new RegExp(`^Redigera aktiviteten ${eventName}`) })).toHaveCount(0);
    await expect(coach.getByRole("button", { name: new RegExp(`^Redigera aktiviteten ${prefix} Egen`) })).toBeVisible();

    // The helper, who only has a share on the season, sees it on the week page and the start page.
    await helper.goto(`/seasons/${season.seasonId}/weeks/${week}`);
    const helperWeek = helper.getByRole("region", { name: "Aktiviteter i veckan" });
    await expect(helperWeek.getByRole("heading", { name: eventName })).toBeVisible();
    await expect(helperWeek.getByText("Samling 9.00 i klubblokalen")).toBeVisible();
    await expect(helperWeek.getByRole("link", { name: /Ändra föreningens aktiviteter/ })).toHaveCount(0);
    await helper.goto(`/?week=${week}`);
    const startLink = helper.getByRole("link", { name: eventName });
    // Shown on each of its three days, each time linked to the season's week page.
    await expect(startLink).toHaveCount(3);
    await expect(startLink.first()).toHaveAttribute("href", `/seasons/${season.seasonId}/weeks/${week}`);
    await expect(helper.getByText(`Föreningsaktivitet · ${organizationName}`).first()).toBeVisible();

    // On the organization page the helper, not an admin, sees it but cannot change it.
    await helper.goto(`/organizations/${organizationId}`);
    const helperEntry = helper.getByRole("listitem", { name: eventName });
    await expect(helperEntry.getByText("Samling 9.00 i klubblokalen")).toBeVisible();
    await expect(helper.getByRole("button", { name: `Ändra ${eventName}` })).toHaveCount(0);
    await expect(helper.getByRole("button", { name: `Ny aktivitet i ${organizationName}` })).toHaveCount(0);

    // The admin renames it there; the week page follows. Deleting it removes it everywhere.
    const renamed = `${prefix} Höstläger`;
    await coach.goto(`/organizations/${organizationId}`);
    const edit = coach.getByRole("dialog", { name: "Redigera aktivitet" });
    await openWith(entry.getByRole("button", { name: `Ändra ${eventName}` }), edit);
    await expect(edit.getByLabel("Beskrivning")).toHaveValue("Samling 9.00 i klubblokalen");
    await edit.getByLabel("Namn").fill(renamed);
    await edit.getByRole("button", { name: "Spara" }).click();
    await expect(edit).toBeHidden();
    await expect(events.getByRole("listitem", { name: renamed })).toBeVisible();
    await helper.goto(`/seasons/${season.seasonId}/weeks/${week}`);
    await expect(helperWeek.getByRole("heading", { name: renamed })).toBeVisible();

    const renamedEntry = events.getByRole("listitem", { name: renamed });
    await openWith(renamedEntry.getByRole("button", { name: `Ändra ${renamed}` }), edit);
    const remove = coach.getByRole("alertdialog", { name: `Ta bort ${renamed}?` });
    await openWith(edit.getByRole("button", { name: "Ta bort aktivitet" }), remove);
    await remove.getByRole("button", { name: "Ta bort", exact: true }).click();
    await expect(events.getByText("Föreningen har inga aktiviteter än.")).toBeVisible();
    await helper.reload();
    await expect(helperWeek.getByRole("heading", { name: `${prefix} Egen` })).toBeVisible();
    await expect(helperWeek.getByRole("heading", { name: renamed })).toHaveCount(0);
  });
});
