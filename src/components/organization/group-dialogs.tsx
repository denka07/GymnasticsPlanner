"use client";

import { ArrowRightLeftIcon, BuildingIcon, UserRoundCogIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";

import {
  moveGroupToOrganizationAction,
  previewMoveToOrganizationAction,
  removeGroupFromOrganizationAction,
  setGroupCoachAction,
} from "@/app/organization-actions";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { formatDayMonth, weekdayOf } from "@/lib/dates";
import type { ShareToDrop } from "@/lib/data/organizations";

import { GroupFateChoice } from "./organization-dialogs";

/** "Byt tränare": an admin picks a member with the coach role as the group's coach. */
export function ChangeCoachDialog({
  groupId,
  groupName,
  coaches,
  currentCoachId,
}: {
  groupId: string;
  groupName: string;
  coaches: { userId: string; name: string }[];
  currentCoachId: string | null;
}) {
  const t = useTranslations("Organizations");
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [coach, setCoach] = useState(currentCoachId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setCoach(currentCoachId ?? "");
      setError(null);
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await setGroupCoachAction(groupId, coach);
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
          <Button variant="outline">
            <UserRoundCogIcon data-icon="inline-start" />
            {t("changeCoach")}
          </Button>
        }
      />
      <DialogContent showCloseButton={false}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("changeCoachTitle", { name: groupName })}</DialogTitle>
          </DialogHeader>
          {coaches.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noCoachesAvailable")}</p>
          ) : (
            <div className="grid gap-2">
              <Label htmlFor={`${id}-coach`}>{t("coachLabel")}</Label>
              <NativeSelect
                id={`${id}-coach`}
                value={coach}
                className="w-full"
                onChange={(e) => setCoach(e.target.value)}
              >
                {currentCoachId === null && (
                  <NativeSelectOption value="" disabled>
                    {t("chooseCoach")}
                  </NativeSelectOption>
                )}
                {coaches.map((c) => (
                  <NativeSelectOption key={c.userId} value={c.userId}>
                    {c.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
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
            <Button type="submit" disabled={pending || coach === "" || coach === currentCoachId}>
              {pending ? tc("saving") : tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Ta bort ur föreningen": an admin deletes the group or gives it to its
 * coach as a personal group (only when it has a coach).
 */
export function RemoveGroupDialog({
  groupId,
  groupName,
  organizationId,
  organizationName,
  coachName,
}: {
  groupId: string;
  groupName: string;
  organizationId: string;
  organizationName: string;
  coachName: string | null;
}) {
  const t = useTranslations("Organizations");
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [fate, setFate] = useState<"delete" | "give">(coachName ? "give" : "delete");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setFate(coachName ? "give" : "delete");
      setError(null);
    }
  }

  function confirm() {
    startTransition(async () => {
      const result = await removeGroupFromOrganizationAction(groupId, organizationId, fate);
      if (result.ok) {
        setOpen(false);
      } else {
        setError(errorMessage(result.error));
      }
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger
        render={
          <Button variant="outline">
            <BuildingIcon data-icon="inline-start" />
            {t("removeGroup")}
          </Button>
        }
      />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("removeGroupTitle", { name: groupName, organization: organizationName })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {coachName ? t("removeGroupText") : t("removeGroupNoCoach")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {coachName && (
          <GroupFateChoice idPrefix={id} coachName={coachName} value={fate} onChange={setFate} />
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
          <Button
            variant={fate === "delete" ? "destructive" : "default"}
            onClick={confirm}
            disabled={pending}
          >
            {fate === "delete" ? tc("delete") : t("removeGroup")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * "Flytta till förening": the owner of a personal group picks one of the
 * organizations they coach in, sees the shares to non-members that will be
 * deleted, and confirms.
 */
export function MoveToOrganizationDialog({
  groupId,
  groupName,
  organizations,
}: {
  groupId: string;
  groupName: string;
  organizations: { id: string; name: string }[];
}) {
  const t = useTranslations("Organizations");
  const tc = useTranslations("Common");
  const tw = useTranslations("Weekdays");
  const errorMessage = useErrorMessage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [organizationId, setOrganizationId] = useState(organizations[0]?.id ?? "");
  const [drop, setDrop] = useState<ShareToDrop[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function check(orgId: string) {
    setDrop(null);
    setError(null);
    startTransition(async () => {
      const result = await previewMoveToOrganizationAction(groupId, orgId);
      if (result.ok) {
        setDrop(result.value);
      } else {
        setError(errorMessage(result.error));
      }
    });
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      const first = organizations[0]?.id ?? "";
      setOrganizationId(first);
      check(first);
    }
  }

  function choose(orgId: string) {
    setOrganizationId(orgId);
    check(orgId);
  }

  function confirm() {
    if (drop === null) {
      return;
    }
    startTransition(async () => {
      const result = await moveGroupToOrganizationAction(
        groupId,
        organizationId,
        drop.map((s) => s.id),
      );
      if (result.ok) {
        setOpen(false);
      } else {
        setError(errorMessage(result.error));
        if (result.error === "sharesChanged") {
          check(organizationId);
        }
      }
    });
  }

  function describe(share: ShareToDrop): string {
    if (share.on.kind === "group") {
      return t("moveShareGroup");
    }
    if (share.on.kind === "season") {
      return t("moveShareSeason", { name: share.on.name });
    }
    const weekday = tw(`d${weekdayOf(share.on.date)}` as "d1");
    return t("moveShareSession", {
      date: `${weekday} ${formatDayMonth(share.on.date)}`,
      season: share.on.season,
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={
          <Button variant="outline">
            <ArrowRightLeftIcon data-icon="inline-start" />
            {t("moveToOrganization")}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("moveTitle", { name: groupName })}</DialogTitle>
          <DialogDescription>{t("moveIntro")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-organization`}>{t("moveOrganizationLabel")}</Label>
          <NativeSelect
            id={`${id}-organization`}
            value={organizationId}
            className="w-full"
            disabled={pending}
            onChange={(e) => choose(e.target.value)}
          >
            {organizations.map((o) => (
              <NativeSelectOption key={o.id} value={o.id}>
                {o.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {drop === null ? (
          !error && <p className="text-sm text-muted-foreground">{t("moveChecking")}</p>
        ) : drop.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("moveNoShares")}</p>
        ) : (
          <div className="grid gap-2">
            <p className="text-sm">{t("moveSharesHeading")}</p>
            <ul className="grid max-h-[40vh] divide-y overflow-y-auto rounded-lg ring-1 ring-foreground/10">
              {drop.map((share) => (
                <li key={share.id} className="grid gap-0.5 px-3 py-2">
                  <span className="truncate font-medium">{share.name ?? share.email}</span>
                  <span className="text-sm text-muted-foreground">
                    {share.name ? `${share.email} · ` : ""}
                    {describe(share)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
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
          <Button onClick={confirm} disabled={pending || drop === null}>
            {pending && drop !== null ? t("moving") : t("move")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
