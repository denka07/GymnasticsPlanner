import "server-only";

import { asc, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { getDb } from "@/db";
import {
  disciplines,
  focusAllocations,
  focusItems,
  seasons,
  trainingSlots,
} from "@/db/schema";
import { requireGroupAccess, requireSeasonOwner } from "@/lib/access";
import {
  alignWeeks,
  planSeasonCopy,
  type SeasonCopyRows,
  type SeasonCopySource,
} from "@/lib/copy-season";
import { weeksBetween } from "@/lib/weeks";

import { copySeasonInput } from "./schemas";

/**
 * Reads what a copy of the season is made from: its training slots,
 * disciplines and focus items, and with `includeAllocations` its focus
 * allocations. No access check; callers check first.
 */
export async function loadCopySource(
  seasonId: string,
  includeAllocations: boolean,
): Promise<SeasonCopySource> {
  const db = getDb();
  const [slotRows, disciplineRows, itemRows] = await Promise.all([
    db.select().from(trainingSlots).where(eq(trainingSlots.seasonId, seasonId)),
    db
      .select()
      .from(disciplines)
      .where(eq(disciplines.seasonId, seasonId))
      .orderBy(asc(disciplines.sortOrder)),
    db
      .select({ item: focusItems })
      .from(focusItems)
      .innerJoin(disciplines, eq(disciplines.id, focusItems.disciplineId))
      .where(eq(disciplines.seasonId, seasonId))
      .orderBy(asc(focusItems.sortOrder)),
  ]);
  const items = itemRows.map((r) => r.item);
  const allocationRows =
    includeAllocations && items.length > 0
      ? await db
          .select()
          .from(focusAllocations)
          .where(
            inArray(
              focusAllocations.focusItemId,
              items.map((i) => i.id),
            ),
          )
      : [];
  return {
    trainingSlots: slotRows,
    disciplines: disciplineRows,
    focusItems: items,
    allocations: allocationRows,
  };
}

/** The inserts for a copy's rows, to run after the new season's own insert. */
export function copyRowStatements(rows: SeasonCopyRows): BatchItem<"pg">[] {
  const db = getDb();
  return [
    rows.trainingSlots.length > 0 && db.insert(trainingSlots).values(rows.trainingSlots),
    rows.disciplines.length > 0 && db.insert(disciplines).values(rows.disciplines),
    rows.focusItems.length > 0 && db.insert(focusItems).values(rows.focusItems),
    rows.allocations.length > 0 && db.insert(focusAllocations).values(rows.allocations),
  ].filter((s) => s !== false);
}

/**
 * Copies a season into a group and returns the new season id. Only the owner
 * of the source season may copy it; the target group needs edit access.
 *
 * Copies training slots, disciplines and focus items (order and categories
 * kept). With `includeAllocations`, also the focus allocations, aligned by
 * position: the n-th week of the source becomes the n-th week of the copy and
 * allocations beyond the last week of the copy are dropped. Events, break
 * weeks and week notes are not copied. All rows are written in one
 * transaction. The copy is never linked to an organization season.
 */
export async function copySeason(
  sourceSeasonId: string,
  input: unknown,
): Promise<string> {
  await requireSeasonOwner(sourceSeasonId);
  const values = copySeasonInput.parse(input);
  await requireGroupAccess(values.groupId, "edit");
  const db = getDb();

  const [[source], copySource] = await Promise.all([
    db.select().from(seasons).where(eq(seasons.id, sourceSeasonId)).limit(1),
    loadCopySource(sourceSeasonId, values.includeAllocations),
  ]);

  const newSeasonId = crypto.randomUUID();
  const rows = planSeasonCopy(
    copySource,
    newSeasonId,
    () => crypto.randomUUID(),
    values.includeAllocations
      ? alignWeeks(
          weeksBetween(source.firstWeek, source.lastWeek),
          weeksBetween(values.firstWeek, values.lastWeek),
        )
      : null,
  );

  // One batch is one transaction: either everything is written or nothing.
  const insertSeason = db.insert(seasons).values({
    id: newSeasonId,
    groupId: values.groupId,
    name: values.name,
    firstWeek: values.firstWeek,
    lastWeek: values.lastWeek,
  });
  await db.batch([insertSeason, ...copyRowStatements(rows)]);
  return newSeasonId;
}
