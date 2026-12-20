/**
 * Pure rules for organization seasons and the group seasons linked to them.
 * See "Organization season" and "Season (additions)" in docs/data-model.md.
 * The server loads what these need, enforces them and writes the result.
 *
 * Weeks are identified by the date of their Monday (`YYYY-MM-DD`), so they
 * compare as strings.
 */
import { weekCount } from "./season-weeks";

/** A range of weeks, both ends Mondays, `firstWeek <= lastWeek`. */
export type WeekRange = { firstWeek: string; lastWeek: string };

/** True when both ranges hold the same weeks. */
export function sameWeeks(a: WeekRange, b: WeekRange): boolean {
  return a.firstWeek === b.firstWeek && a.lastWeek === b.lastWeek;
}

/** Number of weeks the two ranges share; 0 when they do not overlap. */
export function overlapWeeks(a: WeekRange, b: WeekRange): number {
  const first = a.firstWeek > b.firstWeek ? a.firstWeek : b.firstWeek;
  const last = a.lastWeek < b.lastWeek ? a.lastWeek : b.lastWeek;
  return first > last ? 0 : weekCount(first, last);
}

/** Names compare without regard to case and surrounding spaces. */
function sameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("sv") === b.trim().toLocaleLowerCase("sv");
}

/** A season of a group as the suggestion sees it. */
export type CandidateSeason = WeekRange & {
  id: string;
  name: string;
  /** The organization season it is linked to, if any. */
  organizationSeasonId: string | null;
};

/**
 * The season of a group to suggest linking to an organization season: of the
 * group's seasons that are not linked yet, the one whose weeks overlap the
 * organization season's most; ties go to the matching name, then to the
 * later season. Returns null when no unlinked season overlaps at all, so the
 * group gets a new season instead.
 */
export function suggestSeason(
  organizationSeason: WeekRange & { name: string },
  seasons: readonly CandidateSeason[],
): string | null {
  let best: { id: string; overlap: number; named: boolean; firstWeek: string } | null = null;
  for (const season of seasons) {
    if (season.organizationSeasonId !== null) {
      continue;
    }
    const overlap = overlapWeeks(season, organizationSeason);
    if (overlap === 0) {
      continue;
    }
    const candidate = {
      id: season.id,
      overlap,
      named: sameName(season.name, organizationSeason.name),
      firstWeek: season.firstWeek,
    };
    if (best === null || isBetter(candidate, best)) {
      best = candidate;
    }
  }
  return best?.id ?? null;
}

function isBetter(
  a: { id: string; overlap: number; named: boolean; firstWeek: string },
  b: { id: string; overlap: number; named: boolean; firstWeek: string },
): boolean {
  if (a.overlap !== b.overlap) {
    return a.overlap > b.overlap;
  }
  if (a.named !== b.named) {
    return a.named;
  }
  if (a.firstWeek !== b.firstWeek) {
    return a.firstWeek > b.firstWeek;
  }
  return a.id < b.id;
}

/**
 * Weeks a season's data occupies: one week for an allocation, a week row
 * (break or note) or a stored session; the weeks from start to end for an
 * event.
 */
export type DataSpan = WeekRange;

/**
 * What happens to a season that inherits its weeks when the organization
 * season's weeks change from `before` to `after`. The data that the season
 * shows now (the parts of `data` within `before`) must stay visible: when all
 * of it lies within `after` the season follows; otherwise it gets its own
 * weeks, the smallest range covering `after` and that data.
 *
 * Data outside `before` is not shown now and does not count, so a season is
 * never widened to bring back data it was already hiding.
 */
export function weeksAfterChange(
  before: WeekRange,
  after: WeekRange,
  data: readonly DataSpan[],
): { inherits: true } | ({ inherits: false } & WeekRange) {
  let firstWeek = after.firstWeek;
  let lastWeek = after.lastWeek;
  for (const span of data) {
    const first = span.firstWeek > before.firstWeek ? span.firstWeek : before.firstWeek;
    const last = span.lastWeek < before.lastWeek ? span.lastWeek : before.lastWeek;
    if (first > last) {
      continue;
    }
    if (first < firstWeek) {
      firstWeek = first;
    }
    if (last > lastWeek) {
      lastWeek = last;
    }
  }
  return firstWeek === after.firstWeek && lastWeek === after.lastWeek
    ? { inherits: true }
    : { inherits: false, firstWeek, lastWeek };
}

/** What an admin chose for one group when adding groups to an organization season. */
export type GroupChoice = { groupId: string } & (
  | { action: "link"; seasonId: string }
  | { action: "create" }
);

/** A group as the add-groups check sees it. */
export type GroupToAdd = {
  id: string;
  /** Its season linked to this organization season, if any. */
  linkedSeasonId: string | null;
  seasons: readonly { id: string; organizationSeasonId: string | null }[];
};

/**
 * Checks the choices made when adding groups to an organization season: each
 * group of the organization at most once, not one that is already linked,
 * and a season to link that belongs to the group and is not linked yet.
 * Returns an `Errors` key, or null when the choices hold.
 */
export function checkGroupChoices(
  groups: readonly GroupToAdd[],
  choices: readonly GroupChoice[],
): string | null {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const seen = new Set<string>();
  for (const choice of choices) {
    const group = byId.get(choice.groupId);
    if (!group || seen.has(choice.groupId)) {
      return "organizationSeasonChanged";
    }
    seen.add(choice.groupId);
    if (group.linkedSeasonId !== null) {
      return "alreadyLinked";
    }
    if (choice.action === "link") {
      const season = group.seasons.find((s) => s.id === choice.seasonId);
      if (!season) {
        return "organizationSeasonChanged";
      }
      if (season.organizationSeasonId !== null) {
        return "alreadyLinked";
      }
    }
  }
  return null;
}

/**
 * The season a new linked season is copied from: the group's latest, the one
 * whose weeks start last (ties: created last). Null when the group has none.
 */
export function latestSeason<T extends { firstWeek: string; createdAt: Date }>(
  seasons: readonly T[],
): T | null {
  let latest: T | null = null;
  for (const season of seasons) {
    if (
      latest === null ||
      season.firstWeek > latest.firstWeek ||
      (season.firstWeek === latest.firstWeek && season.createdAt > latest.createdAt)
    ) {
      latest = season;
    }
  }
  return latest;
}
