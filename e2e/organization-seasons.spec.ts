import { eq, inArray } from "drizzle-orm";

import { mondayOfIsoWeek } from "../src/lib/weeks";

import { db, devEmail, devUserId, schema } from "./support/db";
import { expect, openWith, test } from "./support/fixtures";
import { seedSeason } from "./support/seed";

test.describe("Organization seasons", () => {
  test("create an organization season, add groups with suggestions, change its weeks", async ({
    coach,
    prefix,
  }) => {
    // Two groups in an organization the coach is admin of. Trupp A has a
    // season with the same weeks as the organization season will have
    // (2031 weeks 34–50) and a stored session in week 35; Trupp B only has a
    // spring season that does not overlap.
    const organizationName = `${prefix} Volt`;
    const a = await seedSeason({
      prefix,
      groupSuffix: "Trupp A",
      start: { year: 2031, week: 34 },
      weekCount: 17,
      weekdays: [1],
      sessions: [{ weekday: 1, week: 1 }],
    });
    const b = await seedSeason({
      prefix,
      groupSuffix: "Trupp B",
      start: { year: 2031, week: 2 },
      weekCount: 10,
      weekdays: [2, 4],
    });
    const springName = `${prefix} Vår`;
    const coachId = await devUserId("coach");
    const organizationId = crypto.randomUUID();
    const d = db();
    await d.batch([
      d.insert(schema.organizations).values({ id: organizationId, name: organizationName, createdBy: coachId }),
      d.insert(schema.memberships).values({
        organizationId,
        email: devEmail("coach"),
        userId: coachId,
        isCoach: true,
        isAdmin: true,
        invitedBy: coachId,
      }),
      d.update(schema.groups).set({ organizationId }).where(inArray(schema.groups.id, [a.groupId, b.groupId])),
      d.update(schema.seasons).set({ name: springName }).where(eq(schema.seasons.id, b.seasonId)),
    ]);

    // The admin creates the organization season.
    const seasonName = `${prefix} 2031 HT`;
    await coach.goto(`/organizations/${organizationId}`);
    const create = coach.getByRole("dialog", { name: `Ny säsong i ${organizationName}` });
    await openWith(coach.getByRole("button", { name: "Ny säsong" }), create);
    await create.getByLabel("Säsongens namn").fill(seasonName);
    const [first, last] = [create.getByRole("group", { name: "Första vecka" }), create.getByRole("group", { name: "Sista vecka" })];
    await first.getByLabel("År").fill("2031");
    await first.getByLabel("Vecka").fill("34");
    await last.getByLabel("År").fill("2031");
    await last.getByLabel("Vecka").fill("50");
    await create.getByRole("button", { name: "Skapa" }).click();
    const entry = coach.getByRole("listitem", { name: seasonName });
    await expect(entry.getByText("v. 34–50, 2031")).toBeVisible();

    // Adding groups suggests linking Trupp A's overlapping season and creating
    // a new season, a copy of the spring season, for Trupp B.
    const add = coach.getByRole("dialog", { name: `Lägg till grupper i ${seasonName}` });
    await openWith(entry.getByRole("button", { name: `Lägg till grupper i ${seasonName}` }), add);
    await expect(add.getByLabel(`Säsong för ${a.groupName}`)).toHaveValue(`link:${a.seasonId}`);
    const choiceB = add.getByLabel(`Säsong för ${b.groupName}`);
    await expect(choiceB).toHaveValue("create");
    await expect(choiceB.locator("option:checked")).toHaveText(`Skapa ny säsong (kopia av ${springName})`);
    await add.getByRole("button", { name: "Lägg till", exact: true }).click();
    await expect(add).toBeHidden();
    await expect(entry.getByRole("link", { name: `${a.groupName} · ${a.seasonName}` })).toBeVisible();
    await expect(entry.getByRole("link", { name: `${b.groupName} · ${seasonName}` })).toBeVisible();

    const linked = await d
      .select({
        id: schema.seasons.id,
        groupId: schema.seasons.groupId,
        inheritsWeeks: schema.seasons.inheritsWeeks,
        firstWeek: schema.seasons.firstWeek,
        lastWeek: schema.seasons.lastWeek,
      })
      .from(schema.seasons)
      .innerJoin(schema.organizationSeasons, eq(schema.organizationSeasons.id, schema.seasons.organizationSeasonId))
      .where(eq(schema.organizationSeasons.organizationId, organizationId));
    expect(linked).toHaveLength(2);
    // Trupp A's weeks are the same, so it inherits them.
    expect(linked.find((s) => s.id === a.seasonId)?.inheritsWeeks).toBe(true);
    const created = linked.find((s) => s.groupId === b.groupId)!;
    expect(created.inheritsWeeks).toBe(true);
    expect(created.firstWeek).toBe(mondayOfIsoWeek(2031, 34));
    // The copy has the spring season's training days.
    const slots = await d
      .select({ weekday: schema.trainingSlots.weekday })
      .from(schema.trainingSlots)
      .where(eq(schema.trainingSlots.seasonId, created.id));
    expect(slots.map((s) => s.weekday).sort()).toEqual([2, 4]);

    // The weeks shrink to 37–50. Trupp A has a session in week 35, so it
    // gets its own weeks 35–50; the new season follows.
    const edit = coach.getByRole("dialog", { name: `Ändra ${seasonName}` });
    await openWith(entry.getByRole("button", { name: `Ändra ${seasonName}` }), edit);
    await edit.getByRole("group", { name: "Första vecka" }).getByLabel("Vecka").fill("37");
    await edit.getByRole("button", { name: "Spara" }).click();
    await expect(coach.getByText("1 säsong fick egna veckor")).toBeVisible();
    await expect(entry.getByText("v. 37–50, 2031")).toBeVisible();
    await expect(entry.getByText("Egna veckor: v. 35–50, 2031")).toBeVisible();

    const after = await d
      .select({
        id: schema.seasons.id,
        inheritsWeeks: schema.seasons.inheritsWeeks,
        firstWeek: schema.seasons.firstWeek,
      })
      .from(schema.seasons)
      .where(inArray(schema.seasons.id, [a.seasonId, created.id]));
    expect(after.find((s) => s.id === a.seasonId)).toMatchObject({
      inheritsWeeks: false,
      firstWeek: mondayOfIsoWeek(2031, 35),
    });
    expect(after.find((s) => s.id === created.id)).toMatchObject({
      inheritsWeeks: true,
      firstWeek: mondayOfIsoWeek(2031, 37),
    });

    // On the new season's setup page the coach can give it its own weeks.
    await coach.goto(`/seasons/${created.id}/setup`);
    const panel = coach.getByRole("region", { name: "Föreningssäsong" });
    await expect(panel.getByText(`Kopplad till ${seasonName} i ${organizationName} (v. 37–50, 2031).`)).toBeVisible();
    await expect(panel.getByText("Säsongen ärver föreningssäsongens veckor")).toBeVisible();
    await panel.getByRole("button", { name: "Använd egna veckor" }).click();
    await expect(panel.getByText("Säsongen har egna veckor.")).toBeVisible();

    // Deleting the organization season keeps both group seasons, unlinked.
    await coach.goto(`/organizations/${organizationId}`);
    const remove = coach.getByRole("alertdialog", { name: `Ta bort ${seasonName}?` });
    await openWith(entry.getByRole("button", { name: `Ta bort ${seasonName}` }), remove);
    await remove.getByRole("button", { name: "Ta bort", exact: true }).click();
    await expect(coach.getByText("Föreningen har inga säsonger än.")).toBeVisible();
    const kept = await d
      .select({ organizationSeasonId: schema.seasons.organizationSeasonId, inheritsWeeks: schema.seasons.inheritsWeeks })
      .from(schema.seasons)
      .where(inArray(schema.seasons.id, [a.seasonId, created.id]));
    expect(kept).toEqual([
      { organizationSeasonId: null, inheritsWeeks: false },
      { organizationSeasonId: null, inheritsWeeks: false },
    ]);
  });
});
