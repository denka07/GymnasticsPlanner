import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";

import { weekdayDate } from "../src/lib/weeks";

import { db, schema } from "./support/db";
import { expect, hydrated, openWith, test } from "./support/fixtures";
import { sessionName, weekNumber } from "./support/names";
import { seedExercise, seedGroupShare, seedHall, seedSeason, seedStation } from "./support/seed";

/** A session's column on the week page. */
function column(page: Page, name: string) {
  return page.getByRole("region", { name });
}

test.describe("Planning a session", () => {
  test("type parts and activities in the outline editor, set durations and see them after a reload", async ({
    coach: page,
    prefix,
  }) => {
    const season = await seedSeason({ prefix, weekdays: [1] });
    const monday = season.weeks[0];
    const name = sessionName(monday);
    await page.goto(`/seasons/${season.seasonId}/weeks/${monday}`);
    await expect(page.getByRole("heading", { level: 1, name: `Vecka ${weekNumber(monday)}` })).toBeVisible();

    const col = column(page, name);
    await expect(col.getByText("Inte planerat än")).toBeVisible();
    const editor = col.getByRole("group", { name: `Innehåll i passet ${name}` });

    // Enter makes a new line; Tab turns a part into a line under the part
    // above; Enter on an empty line makes it a part again.
    await (await hydrated(editor.getByRole("textbox", { name: "Del 1" }))).click();
    await page.keyboard.type("Uppvärmning");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Hopprep");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Spring runt");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Trampett");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Rakt hopp");

    await expect(editor.getByRole("textbox", { name: "Del 2" })).toHaveValue("Trampett");
    await expect(editor.getByRole("textbox", { name: "Rad under Uppvärmning" })).toHaveCount(2);
    await expect(editor.getByRole("textbox", { name: "Rad under Trampett" })).toHaveValue("Rakt hopp");

    await editor.getByRole("spinbutton", { name: "Längd i minuter för Uppvärmning" }).fill("15");
    await editor.getByRole("spinbutton", { name: "Längd i minuter för Trampett" }).fill("30");
    await expect(editor.getByText("Summa 45 min av 90 min")).toBeVisible();
    // Parts get clock times from the session's start, 17:00.
    await expect(editor.getByText("Börjar 17:15")).toBeAttached();
    await expect(col.getByRole("status")).toHaveText("Sparat");
    await expect(col.getByRole("link", { name: "Öppna pass" })).toHaveAttribute("target", "_blank");

    await page.reload();
    const after = column(page, name).getByRole("group", { name: `Innehåll i passet ${name}` });
    await expect(after.getByRole("textbox", { name: "Del 1" })).toHaveValue("Uppvärmning");
    await expect(after.getByRole("textbox", { name: "Rad under Uppvärmning" })).toHaveText(["Hopprep", "Spring runt"]);
    await expect(after.getByRole("textbox", { name: "Del 2" })).toHaveValue("Trampett");
    await expect(after.getByRole("textbox", { name: "Rad under Trampett" })).toHaveValue("Rakt hopp");
    await expect(after.getByRole("spinbutton", { name: "Längd i minuter för Uppvärmning" })).toHaveValue("15");
    await expect(after.getByRole("spinbutton", { name: "Längd i minuter för Trampett" })).toHaveValue("30");
    await expect(column(page, name).getByText("Inte planerat än")).toBeHidden();
  });

  test("copy the content of another session, replacing what is there", async ({ coach: page, prefix }) => {
    const season = await seedSeason({
      prefix,
      weekdays: [1, 3],
      sessions: [
        {
          weekday: 1,
          week: 1,
          parts: [
            { title: "Samling", minutes: 10 },
            { title: "Tumbling", minutes: 40, activities: ["Rondat", "Flickis"] },
          ],
        },
        { weekday: 3, week: 0, parts: [{ title: "Gammal del", activities: ["Ska bort"] }] },
      ],
    });
    const source = weekdayDate(season.weeks[1], 1);
    const target = weekdayDate(season.weeks[0], 3);
    const targetName = sessionName(target);
    await page.goto(`/seasons/${season.seasonId}/weeks/${season.weeks[0]}`);

    const col = column(page, targetName);
    await expect(col.getByRole("textbox", { name: "Del 1" })).toHaveValue("Gammal del");
    const menu = page.getByRole("menu");
    await openWith(col.getByRole("button", { name: `Åtgärder för passet ${targetName}` }), menu);
    await menu.getByRole("menuitem", { name: "Kopiera från pass …" }).click();

    const dialog = page.getByRole("dialog", { name: `Kopiera till ${targetName}` });
    await dialog
      .getByRole("radio", { name: new RegExp(`^${sessionName(source)}, vecka ${weekNumber(source)}`) })
      .check();
    await dialog.getByRole("button", { name: "Kopiera" }).click();
    // The target has content, so the copy asks first.
    const confirm = page.getByRole("dialog", { name: "Ersätta innehållet?" });
    await confirm.getByRole("button", { name: "Ersätt" }).click();
    await expect(confirm).toBeHidden();

    await expect(col.getByRole("textbox", { name: "Del 1" })).toHaveValue("Samling");
    await expect(col.getByRole("textbox", { name: "Del 2" })).toHaveValue("Tumbling");
    await expect(col.getByRole("textbox", { name: "Rad under Tumbling" })).toHaveText(["Rondat", "Flickis"]);

    await page.reload();
    const after = column(page, targetName);
    await expect(after.getByRole("textbox", { name: "Del 1" })).toHaveValue("Samling");
    await expect(after.getByRole("spinbutton", { name: "Längd i minuter för Tumbling" })).toHaveValue("40");
    await expect(after.getByRole("textbox", { name: "Rad under Tumbling" })).toHaveText(["Rondat", "Flickis"]);
    await expect(after.getByText("Gammal del")).toHaveCount(0);
  });

  test("copy from the group before in the same hall, offered first, and from other groups", async ({
    coach: page,
    prefix,
  }) => {
    const hallId = await seedHall(`${prefix} C-salen`);
    const otherHallId = await seedHall(`${prefix} AB-hallen`);
    // Group A trains 17:00–18:30 in the hall, group B right after it; group C
    // in another hall the week before.
    const before = await seedSeason({
      prefix,
      groupSuffix: "Trupp A",
      weekdays: [1],
      hallId,
      sessions: [{ weekday: 1, week: 1, parts: [{ title: "Trampett", activities: ["Bakvänd trampett"] }] }],
    });
    const elsewhere = await seedSeason({
      prefix,
      groupSuffix: "Trupp C",
      weekdays: [3],
      hallId: otherHallId,
      sessions: [{ weekday: 3, week: 0, parts: [{ title: "Styrka" }] }],
    });
    await db().insert(schema.sessionPlans).values({ sessionId: elsewhere.sessionIds[0], isMain: true });
    const season = await seedSeason({
      prefix,
      groupSuffix: "Trupp B",
      weekdays: [1],
      hallId,
      time: { start: "18:30", end: "20:00" },
    });
    const monday = season.weeks[1];
    const targetName = sessionName(monday);
    await page.goto(`/seasons/${season.seasonId}/weeks/${monday}`);

    const col = column(page, targetName);
    await expect(col.getByText("Inte planerat än")).toBeVisible();
    const menu = page.getByRole("menu");
    await openWith(col.getByRole("button", { name: `Åtgärder för passet ${targetName}` }), menu);
    await menu.getByRole("menuitem", { name: "Kopiera från pass …" }).click();

    const dialog = page.getByRole("dialog", { name: `Kopiera till ${targetName}` });
    const sameHall = dialog.getByRole("group", { name: "Samma hall samma dag" });
    const neighbour = sameHall.getByRole("radio", {
      name: new RegExp(`^${before.groupName}: ${sessionName(monday)}, vecka ${weekNumber(monday)}`),
    });
    await expect(neighbour).toBeChecked();
    await expect(sameHall.getByText(`${before.seasonName} · 17:00–18:30 · ${prefix} C-salen · 1 del`)).toBeVisible();
    // Group C's session has a drawing made for another hall, so choosing it warns.
    const wednesday = weekdayDate(elsewhere.weeks[0], 3);
    await dialog
      .getByRole("group", { name: /^Andra grupper och säsonger/ })
      .getByRole("radio", { name: new RegExp(`^${elsewhere.groupName}: ${sessionName(wednesday)}`) })
      .check();
    await expect(dialog.getByRole("note")).toHaveText(
      `Ritningarna i det passet är gjorda för ${prefix} AB-hallen, men det här passet är i ${prefix} C-salen. Sakerna hamnar på samma ställen och kan behöva flyttas.`,
    );
    await neighbour.check();
    await expect(dialog.getByRole("note")).toHaveCount(0);

    // The placeholder is empty, so the copy does not ask first.
    await dialog.getByRole("button", { name: "Kopiera" }).click();
    await expect(dialog).toBeHidden();
    await expect(col.getByRole("textbox", { name: "Del 1" })).toHaveValue("Trampett");

    await page.reload();
    const after = column(page, targetName);
    await expect(after.getByRole("textbox", { name: "Del 1" })).toHaveValue("Trampett");
    await expect(after.getByRole("textbox", { name: "Rad under Trampett" })).toHaveValue("Bakvänd trampett");
  });

  test("copying from a shared group turns links to its owner's personal items into text", async ({
    coach: page,
    prefix,
  }) => {
    // The help coach's group, shared with the coach, links the help coach's
    // own station and exercise, and places the station in a drawing.
    const exerciseId = await seedExercise("helper", `${prefix} Pikerad volt`);
    const stationId = await seedStation("helper", `${prefix} Bakvänd trampett`, [exerciseId]);
    const shared = await seedSeason({
      prefix,
      owner: "helper",
      groupSuffix: "Hjälptrupp",
      weekdays: [1],
      sessions: [
        {
          weekday: 1,
          week: 0,
          parts: [{ title: "Trampett", activities: [{ text: "filma", stationId, exerciseIds: [exerciseId] }] }],
        },
      ],
    });
    await seedGroupShare(shared.groupId, "coach", "view");
    const planId = crypto.randomUUID();
    await db().insert(schema.sessionPlans).values({ id: planId, sessionId: shared.sessionIds[0], isMain: true });
    await db()
      .insert(schema.planItems)
      .values({ id: crypto.randomUUID(), planId, kind: "station", stationId, xCm: 500, yCm: 500, layer: 0 });

    const season = await seedSeason({ prefix, weekdays: [3] });
    const target = weekdayDate(season.weeks[0], 3);
    const targetName = sessionName(target);
    await page.goto(`/seasons/${season.seasonId}/weeks/${season.weeks[0]}`);
    const col = column(page, targetName);
    const menu = page.getByRole("menu");
    await openWith(col.getByRole("button", { name: `Åtgärder för passet ${targetName}` }), menu);
    await menu.getByRole("menuitem", { name: "Kopiera från pass …" }).click();
    const dialog = page.getByRole("dialog", { name: `Kopiera till ${targetName}` });
    await dialog
      .getByRole("radio", { name: new RegExp(`^${shared.groupName}: ${sessionName(weekdayDate(shared.weeks[0], 1))}`) })
      .check();
    await dialog.getByRole("button", { name: "Kopiera" }).click();
    await expect(dialog).toBeHidden();

    // The names stay in the text; the links do not.
    const line = col.getByRole("textbox", { name: "Rad under Trampett" });
    await expect(line).toHaveValue(`${prefix} Bakvänd trampett, ${prefix} Pikerad volt: filma`);
    const [stored] = await db()
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(eq(schema.sessions.seasonId, season.seasonId));
    const activityRows = await db()
      .select({ id: schema.activities.id, stationId: schema.activities.stationId })
      .from(schema.activities)
      .innerJoin(schema.sessionParts, eq(schema.sessionParts.id, schema.activities.sessionPartId))
      .where(eq(schema.sessionParts.sessionId, stored.id));
    expect(activityRows).toHaveLength(1);
    expect(activityRows[0].stationId).toBeNull();
    const links = await db()
      .select()
      .from(schema.activityExercises)
      .where(eq(schema.activityExercises.activityId, activityRows[0].id));
    expect(links).toHaveLength(0);

    // The placed station is an adapted copy in the drawing, without the station.
    const placed = await db()
      .select({ stationId: schema.planItems.stationId, isAdapted: schema.planItems.isAdapted, name: schema.planItems.stationName })
      .from(schema.planItems)
      .innerJoin(schema.sessionPlans, eq(schema.sessionPlans.id, schema.planItems.planId))
      .where(eq(schema.sessionPlans.sessionId, stored.id));
    expect(placed).toEqual([{ stationId: null, isAdapted: true, name: `${prefix} Bakvänd trampett` }]);
  });
});
