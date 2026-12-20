"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { setSeasonWeeksModeAction, unlinkSeasonAction } from "@/app/organization-actions";
import { useErrorMessage } from "@/components/plan/use-error-message";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { SeasonLink } from "@/lib/data/organization-seasons";

import { useWeekRangeText } from "./organization-season-dialogs";

/**
 * The organization season a season is linked to, on its setup page: whether
 * it inherits the weeks, a switch between inherited and own weeks for the
 * group's coach and admins, and unlinking for admins.
 */
export function SeasonLinkPanel({
  seasonId,
  seasonName,
  link,
}: {
  seasonId: string;
  seasonName: string;
  link: SeasonLink;
}) {
  const t = useTranslations("OrganizationSeasons");
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const weekRange = useWeekRangeText();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const weeks = weekRange(link);

  function setMode(mode: "inherit" | "own") {
    setError(null);
    startTransition(async () => {
      const result = await setSeasonWeeksModeAction(seasonId, mode);
      if (!result.ok) {
        setError(errorMessage(result.error));
      }
    });
  }

  return (
    <section aria-labelledby="season-link-heading" className="grid gap-3">
      <h2 id="season-link-heading" className="font-heading text-xl font-semibold">
        {t("linkHeading")}
      </h2>
      <div className="grid gap-1">
        <p>
          {t("linkedTo", {
            season: link.organizationSeasonName,
            organization: link.organizationName,
            weeks,
          })}
        </p>
        <p className="text-muted-foreground">{link.inheritsWeeks ? t("inherits") : t("hasOwnWeeks")}</p>
      </div>
      {(link.canChangeWeeksMode || link.canUnlink) && (
        <div className="flex flex-wrap gap-2">
          {link.canChangeWeeksMode &&
            (link.inheritsWeeks ? (
              <Button variant="outline" onClick={() => setMode("own")} disabled={pending}>
                {t("useOwnWeeks")}
              </Button>
            ) : (
              <Confirm
                trigger={
                  <Button variant="outline" disabled={pending}>
                    {t("useInheritedWeeks")}
                  </Button>
                }
                title={t("inheritTitle")}
                description={t("inheritText", { weeks })}
                confirmLabel={t("inheritConfirm")}
                action={() => setSeasonWeeksModeAction(seasonId, "inherit")}
              />
            ))}
          {link.canUnlink && (
            <Confirm
              trigger={
                <Button variant="outline" disabled={pending}>
                  {t("unlink")}
                </Button>
              }
              title={t("unlinkTitle", { name: seasonName })}
              description={t("unlinkText", { season: link.organizationSeasonName })}
              confirmLabel={t("unlinkConfirm")}
              action={() => unlinkSeasonAction(seasonId)}
            />
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {pending && <p className="sr-only">{tc("saving")}</p>}
    </section>
  );
}

/** Asks before an action and shows its error, if any. */
function Confirm({
  trigger,
  title,
  description,
  confirmLabel,
  action,
}: {
  trigger: React.ReactElement;
  title: string;
  description: string;
  confirmLabel: string;
  action: () => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next: boolean) {
    setOpen(next);
    setError(null);
  }

  function confirm() {
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        setOpen(false);
      } else {
        setError(errorMessage(result.error));
      }
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger render={trigger} />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
          <Button onClick={confirm} disabled={pending}>
            {pending ? tc("saving") : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
