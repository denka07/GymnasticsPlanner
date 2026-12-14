/**
 * Which sessions "Kopiera från pass …" offers, and in what order. Pure, so it
 * can be unit-tested.
 *
 * The dialog offers every session with content in the target's own season,
 * and sessions with content in the other seasons the user can open (other
 * groups included) dated within OTHER_SEASON_WEEKS weeks of the target's
 * week. Sessions on the same day in the same hall come first, nearest in
 * time first: they are the groups training right before or after, whose
 * stations the coach wants to keep standing.
 */
import { addWeeks, weekdayDate } from "./weeks";

/** How many weeks before and after the target's week other seasons' sessions are offered. */
export const OTHER_SEASON_WEEKS = 4;

export type CopySource = {
  id: string;
  seasonId: string;
  groupName: string;
  seasonName: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  hallId: string | null;
  partCount: number;
  /** How many drawn plans the session has; they are copied too. */
  planCount: number;
};

export type CopyTarget = {
  /** Null for a slot's placeholder, which is not stored yet. */
  sessionId: string | null;
  seasonId: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  hallId: string | null;
};

export type CopySections<S> = {
  /** Same date and hall as the target, nearest in time first. */
  sameHall: S[];
  /** The rest of the target's season, in the order given (newest first). */
  season: S[];
  /** The rest, from other seasons and groups, in the order given (newest first). */
  others: S[];
};

/** The dates, inclusive, within which other seasons' sessions are offered for a week. */
export function otherSeasonWindow(weekStart: string): { from: string; to: string } {
  return {
    from: addWeeks(weekStart, -OTHER_SEASON_WEEKS),
    to: weekdayDate(addWeeks(weekStart, OTHER_SEASON_WEEKS), 7),
  };
}

/** Minutes after midnight of `HH:MM` or `HH:MM:SS`, or null. */
function minutes(time: string | null): number | null {
  const m = time === null ? null : /^(\d{2}):(\d{2})/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * Minutes between two sessions on the same day: 0 when they touch or
 * overlap, Infinity when a start time is missing. A missing end time counts
 * as the start time.
 */
export function minutesApart(
  a: Pick<CopySource, "startTime" | "endTime">,
  b: Pick<CopySource, "startTime" | "endTime">,
): number {
  const aStart = minutes(a.startTime);
  const bStart = minutes(b.startTime);
  if (aStart === null || bStart === null) {
    return Infinity;
  }
  const aEnd = minutes(a.endTime) ?? aStart;
  const bEnd = minutes(b.endTime) ?? bStart;
  return Math.max(0, bStart - aEnd, aStart - bEnd);
}

/** Splits the sources into the dialog's sections; the target itself is left out. */
export function copySections<S extends CopySource>(
  target: CopyTarget,
  sources: readonly S[],
): CopySections<S> {
  const sameHall: S[] = [];
  const season: S[] = [];
  const others: S[] = [];
  for (const s of sources) {
    if (s.id === target.sessionId) {
      continue;
    }
    if (target.hallId !== null && s.hallId === target.hallId && s.date === target.date) {
      sameHall.push(s);
    } else if (s.seasonId === target.seasonId) {
      season.push(s);
    } else {
      others.push(s);
    }
  }
  // A stable sort keeps the given order between sessions as far apart.
  sameHall.sort((a, b) => {
    const da = minutesApart(target, a);
    const db = minutesApart(target, b);
    return da === db ? 0 : da < db ? -1 : 1;
  });
  return { sameHall, season, others };
}

/**
 * The source chosen when the dialog opens: the nearest session in the same
 * hall that day, else the same weekday one week earlier in the season, else
 * the newest in the season, else the newest elsewhere.
 */
export function defaultCopySource<S extends CopySource>(
  target: Pick<CopyTarget, "date">,
  sections: CopySections<S>,
): S | null {
  const weekBefore = addWeeks(target.date, -1);
  return (
    sections.sameHall[0] ??
    sections.season.find((s) => s.date === weekBefore) ??
    sections.season[0] ??
    sections.others[0] ??
    null
  );
}

/**
 * True when copying the source would bring drawings made for another hall
 * than the target's (or into a session without a hall): their items keep
 * their positions, so they may land in the wrong place.
 */
export function plansFromOtherHall(
  target: Pick<CopyTarget, "hallId">,
  source: Pick<CopySource, "hallId" | "planCount">,
): boolean {
  return source.planCount > 0 && source.hallId !== target.hallId;
}
