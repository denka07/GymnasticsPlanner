"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition, type ReactElement } from "react";
import { toast } from "sonner";

import {
  addGroupsToOrganizationSeasonAction,
  listGroupsToLinkAction,
} from "@/app/organization-actions";
import { WeekFields } from "@/components/plan/season-dialog";
import { useErrorMessage } from "@/components/plan/use-error-message";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/action-result";
import type { GroupToLink } from "@/lib/data/organization-seasons";
import type { OrganizationSeasonInput } from "@/lib/data/schemas";
import type { GroupChoice } from "@/lib/organization-seasons";
import { isValidIsoWeek, weekCount, weekInputToMonday, type WeekInput } from "@/lib/season-weeks";
import { isoWeek } from "@/lib/weeks";

/** "v. 34–50, 2026", or with both years when the range crosses a new year. */
export function useWeekRangeText(): (range: { firstWeek: string; lastWeek: string }) => string {
  const t = useTranslations("Seasons");
  return ({ firstWeek, lastWeek }) => {
    const first = isoWeek(firstWeek);
    const last = isoWeek(lastWeek);
    return first.year === last.year
      ? t("weekRange", { first: first.week, last: last.week, year: first.year })
      : t("weekRangeAcrossYears", {
          first: first.week,
          firstYear: first.year,
          last: last.week,
          lastYear: last.year,
        });
  };
}

type FormState = { name: string; firstYear: string; firstWeek: string; lastYear: string; lastWeek: string };

function toNumber(value: string): number {
  return value.trim() === "" ? Number.NaN : Number(value);
}

function toInput(state: FormState): OrganizationSeasonInput {
  return {
    name: state.name,
    firstWeek: { year: toNumber(state.firstYear), week: toNumber(state.firstWeek) },
    lastWeek: { year: toNumber(state.lastYear), week: toNumber(state.lastWeek) },
  };
}

function toState(initial: { name: string; firstWeek: WeekInput; lastWeek: WeekInput } | undefined): FormState {
  if (!initial) {
    const now = isoWeek(new Date().toISOString().slice(0, 10));
    return {
      name: "",
      firstYear: String(now.year),
      firstWeek: String(now.week),
      lastYear: String(now.year),
      lastWeek: String(Math.min(now.week + 16, 52)),
    };
  }
  return {
    name: initial.name,
    firstYear: String(initial.firstWeek.year),
    firstWeek: String(initial.firstWeek.week),
    lastYear: String(initial.lastWeek.year),
    lastWeek: String(initial.lastWeek.week),
  };
}

/**
 * Creates or edits an organization season: name and weeks. After a change of
 * weeks, says how many inheriting seasons got their own weeks instead.
 */
export function OrganizationSeasonDialog({
  trigger,
  title,
  submitLabel,
  initial,
  action,
}: {
  trigger: ReactElement;
  title: string;
  submitLabel: string;
  initial?: { name: string; firstWeek: WeekInput; lastWeek: WeekInput };
  action: (
    input: OrganizationSeasonInput,
  ) => Promise<ActionResult | { ok: true; value: number }>;
}) {
  const t = useTranslations("OrganizationSeasons");
  const ts = useTranslations("Seasons");
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FormState>(() => toState(initial));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setState(toState(initial));
      setError(null);
    }
  }

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setState((s) => ({ ...s, [key]: value }));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await action(toInput(state));
      if (!result.ok) {
        setError(errorMessage(result.error));
        return;
      }
      setOpen(false);
      const own = "value" in result ? result.value : 0;
      if (own > 0) {
        toast.info(t("weeksChangedOwn", { count: own }));
      }
    });
  }

  const input = toInput(state);
  const count =
    isValidIsoWeek(input.firstWeek) && isValidIsoWeek(input.lastWeek)
      ? weekCount(weekInputToMonday(input.firstWeek), weekInputToMonday(input.lastWeek))
      : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={trigger} />
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-name`}>{t("nameLabel")}</Label>
            <Input
              id={`${id}-name`}
              value={state.name}
              placeholder={t("namePlaceholder")}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => set("name", e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <WeekFields
              id={`${id}-first`}
              legend={ts("firstWeek")}
              year={state.firstYear}
              week={state.firstWeek}
              onYear={(v) => set("firstYear", v)}
              onWeek={(v) => set("firstWeek", v)}
            />
            <WeekFields
              id={`${id}-last`}
              legend={ts("lastWeek")}
              year={state.lastYear}
              week={state.lastWeek}
              onYear={(v) => set("lastYear", v)}
              onWeek={(v) => set("lastWeek", v)}
            />
          </div>
          {count > 0 && <p className="-mt-3 text-sm text-muted-foreground">{ts("weekCount", { count })}</p>}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? tc("saving") : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The value of a group's choice in the select: "create", "skip" or "link:<season id>". */
type ChoiceValue = string;

function initialChoice(group: GroupToLink): ChoiceValue {
  return group.suggestion.action === "link" ? `link:${group.suggestion.seasonId}` : "create";
}

/**
 * "Lägg till grupper": lists every group of the organization with a
 * prefilled choice (link the season that overlaps most, otherwise create a
 * new one), which the admin can change or skip. Admins only; the server
 * checks the choices again.
 */
export function AddGroupsDialog({
  organizationSeasonId,
  name,
}: {
  organizationSeasonId: string;
  name: string;
}) {
  const t = useTranslations("OrganizationSeasons");
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const weekRange = useWeekRangeText();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<GroupToLink[] | null>(null);
  const [choices, setChoices] = useState<Record<string, ChoiceValue>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setGroups(null);
      setError(null);
      startTransition(async () => {
        const result = await listGroupsToLinkAction(organizationSeasonId);
        if (result.ok) {
          setGroups(result.value);
          setChoices(
            Object.fromEntries(
              result.value.filter((g) => g.linkedSeason === null).map((g) => [g.id, initialChoice(g)]),
            ),
          );
        } else {
          setError(errorMessage(result.error));
        }
      });
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const chosen = Object.entries(choices).flatMap(([groupId, value]): GroupChoice[] =>
      value === "skip"
        ? []
        : value === "create"
          ? [{ groupId, action: "create" }]
          : [{ groupId, action: "link", seasonId: value.slice("link:".length) }],
    );
    if (chosen.length === 0) {
      setError(t("nothingChosen"));
      return;
    }
    startTransition(async () => {
      const result = await addGroupsToOrganizationSeasonAction(organizationSeasonId, chosen);
      if (result.ok) {
        setOpen(false);
      } else {
        setError(errorMessage(result.error));
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" aria-label={t("addGroupsFor", { name })}>
            {t("addGroups")}
          </Button>
        }
      />
      <DialogContent showCloseButton={false} className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>{t("addGroupsTitle", { name })}</DialogTitle>
            <DialogDescription>{t("addGroupsText", { name })}</DialogDescription>
          </DialogHeader>
          {groups === null ? (
            !error && <p className="text-sm text-muted-foreground">{tc("loading")}</p>
          ) : groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noGroups")}</p>
          ) : (
            <ul className="grid gap-3">
              {groups.map((group) => {
                const selectId = `${id}-${group.id}`;
                return (
                  <li key={group.id} className="grid gap-2 rounded-lg p-3 ring-1 ring-foreground/10">
                    {group.linkedSeason ? (
                      <>
                        <span className="font-medium">{group.name}</span>
                        <span className="text-sm text-muted-foreground">
                          {t("alreadyLinked", { season: group.linkedSeason.name })}
                        </span>
                      </>
                    ) : (
                      <>
                        <Label htmlFor={selectId} className="font-medium">
                          <span className="sr-only">{t("choiceLabel", { name: group.name })}</span>
                          <span aria-hidden>{group.name}</span>
                        </Label>
                        <NativeSelect
                          id={selectId}
                          className="w-full"
                          value={choices[group.id] ?? "skip"}
                          onChange={(e) =>
                            setChoices((current) => ({ ...current, [group.id]: e.target.value }))
                          }
                        >
                          {group.seasons
                            .filter((s) => !s.linkedElsewhere)
                            .map((s) => (
                              <NativeSelectOption key={s.id} value={`link:${s.id}`}>
                                {t("choiceLink", { season: s.name, weeks: weekRange(s) })}
                              </NativeSelectOption>
                            ))}
                          <NativeSelectOption value="create">
                            {group.copyFrom
                              ? t("choiceCreateCopy", { season: group.copyFrom })
                              : t("choiceCreateEmpty")}
                          </NativeSelectOption>
                          <NativeSelectOption value="skip">{t("choiceSkip")}</NativeSelectOption>
                        </NativeSelect>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending || groups === null}>
              {pending && groups !== null ? t("adding") : t("add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
