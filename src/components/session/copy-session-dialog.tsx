"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";

import { useErrorMessage } from "@/components/plan/use-error-message";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  copySections,
  defaultCopySource,
  OTHER_SEASON_WEEKS,
  plansFromOtherHall,
  type CopySource,
  type CopyTarget,
} from "@/lib/copy-sources";
import { formatDayMonth, shortTime, weekdayOf } from "@/lib/dates";
import { isoWeek } from "@/lib/weeks";

export type CopySourceOption = CopySource;

/**
 * Picks another session to copy content from: first those in the same hall
 * the same day, then the rest of the season, then other groups' and
 * seasons' sessions near the week (see src/lib/copy-sources.ts). When the
 * target already has content, a second step asks before replacing it. When
 * the chosen source's drawings were made for another hall, a note says so.
 * `copy` returns an error key or null.
 */
export function CopySessionDialog({
  open,
  onOpenChange,
  targetName,
  target,
  targetHasContent,
  sources,
  halls,
  copy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetName: string;
  target: CopyTarget;
  targetHasContent: boolean;
  /** Newest first; the target itself is left out here. */
  sources: CopySourceOption[];
  /** Every hall, to name the sources' and the target's. */
  halls: { id: string; name: string }[];
  copy: (sourceId: string) => Promise<string | null>;
}) {
  const t = useTranslations("Session");
  const tc = useTranslations("Common");
  const tw = useTranslations("Weekdays");
  const errorMessage = useErrorMessage();
  const id = useId();
  const [selected, setSelected] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [wasOpen, setWasOpen] = useState(open);

  const sections = copySections(target, sources);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSelected(defaultCopySource(target, sections)?.id ?? null);
      setConfirming(false);
      setError(null);
    }
  }

  const hallName = (hallId: string | null) =>
    halls.find((h) => h.id === hallId)?.name ?? null;
  const label = (s: CopySourceOption) => {
    const when = t("copySourceLabel", {
      weekday: tw(`d${weekdayOf(s.date)}` as "d1"),
      date: formatDayMonth(s.date),
      week: isoWeek(s.date).week,
    });
    return s.seasonId === target.seasonId ? when : t("copySourceOtherLabel", { group: s.groupName, when });
  };
  const details = (s: CopySourceOption) => {
    const start = shortTime(s.startTime);
    const end = shortTime(s.endTime);
    return [
      s.seasonId === target.seasonId ? null : s.seasonName,
      start && end ? `${start}–${end}` : start,
      hallName(s.hallId) ?? s.location,
      t("copyParts", { count: s.partCount }),
    ]
      .filter(Boolean)
      .join(" · ");
  };

  function run() {
    if (!selected) {
      return;
    }
    startTransition(async () => {
      const key = await copy(selected);
      if (key === null) {
        onOpenChange(false);
      } else {
        setConfirming(false);
        setError(errorMessage(key));
      }
    });
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (targetHasContent && !confirming) {
      setConfirming(true);
      return;
    }
    run();
  }

  const source = sources.find((s) => s.id === selected);
  let otherHallNote: string | null = null;
  if (source && plansFromOtherHall(target, source)) {
    const sourceHall = hallName(source.hallId) ?? t("copyUnknownHall");
    const targetHall = hallName(target.hallId);
    otherHallNote =
      targetHall === null
        ? t("copyOtherHallNoTarget", { sourceHall })
        : t("copyOtherHall", { sourceHall, targetHall });
  }
  const groups = [
    { key: "sameHall", heading: t("copySameHall"), help: null, items: sections.sameHall },
    { key: "season", heading: t("copyThisSeason"), help: null, items: sections.season },
    {
      key: "others",
      heading: t("copyOthers"),
      help: t("copyOthersHelp", { weeks: OTHER_SEASON_WEEKS }),
      items: sections.others,
    },
  ].filter((g) => g.items.length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>
              {confirming ? t("copyConfirmTitle") : t("copyTitle", { name: targetName })}
            </DialogTitle>
            <DialogDescription>
              {confirming && source
                ? t("copyConfirmText", { name: targetName, source: label(source) })
                : t("copyIntro")}
            </DialogDescription>
          </DialogHeader>
          {!confirming &&
            (groups.length === 0 ? (
              <p className="text-muted-foreground">{t("copyNone")}</p>
            ) : (
              <div className="grid max-h-80 gap-3 overflow-y-auto">
                {groups.map((g) => (
                  <fieldset key={g.key} className="grid gap-1">
                    <legend className="mb-1 px-2 text-sm font-medium">
                      {g.heading}
                      {g.help && (
                        <span className="block font-normal text-muted-foreground">{g.help}</span>
                      )}
                    </legend>
                    {g.items.map((s) => (
                      <label
                        key={s.id}
                        htmlFor={`${id}-${s.id}`}
                        className="flex cursor-pointer items-baseline gap-2 rounded-md px-2 py-1.5 hover:bg-muted has-checked:bg-muted"
                      >
                        <input
                          type="radio"
                          id={`${id}-${s.id}`}
                          name={`${id}-source`}
                          value={s.id}
                          checked={selected === s.id}
                          onChange={() => setSelected(s.id)}
                          className="translate-y-0.5 accent-primary"
                        />
                        <span className="min-w-0 flex-1">
                          {label(s)}
                          <span className="block text-sm text-muted-foreground">{details(s)}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                ))}
              </div>
            ))}
          {otherHallNote && (
            <p role="note" className="text-sm text-muted-foreground">
              {otherHallNote}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => (confirming ? setConfirming(false) : onOpenChange(false))}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              variant={confirming ? "destructive" : "default"}
              disabled={pending || !selected}
            >
              {pending ? t("copying") : confirming ? t("copyReplace") : t("copySubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
