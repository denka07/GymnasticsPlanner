"use client";

import { LogOutIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";

import {
  deleteOrganizationAction,
  leaveOrganizationAction,
  listGroupsToSettleAction,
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
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { GroupToSettle } from "@/lib/data/organizations";

type Fate = "delete" | "give";

/** "Lämna föreningen": asks first; the server refuses the last admin. */
export function LeaveOrganizationButton({
  organizationId,
  name,
}: {
  organizationId: string;
  name: string;
}) {
  const t = useTranslations("Organizations");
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
      const result = await leaveOrganizationAction(organizationId);
      // Success redirects to the start page.
      if (!result.ok) {
        setError(errorMessage(result.error));
      }
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger
        render={
          <Button variant="outline">
            <LogOutIcon data-icon="inline-start" />
            {t("leave")}
          </Button>
        }
      />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("leaveTitle", { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t("leaveText")}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
          <Button variant="destructive" onClick={confirm} disabled={pending}>
            {pending ? t("leaving") : t("leaveConfirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * "Ta bort förening": lists every group of the organization and asks, per
 * group, whether to delete it or give it to its coach. Admins only; the
 * server checks the choices again.
 */
export function DeleteOrganizationDialog({
  organizationId,
  name,
}: {
  organizationId: string;
  name: string;
}) {
  const t = useTranslations("Organizations");
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<GroupToSettle[] | null>(null);
  const [fates, setFates] = useState<Record<string, Fate>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setGroups(null);
      setError(null);
      startTransition(async () => {
        const result = await listGroupsToSettleAction(organizationId);
        if (result.ok) {
          setGroups(result.value);
          // Groups with a coach go to the coach at first; nothing is deleted unasked.
          setFates(
            Object.fromEntries(
              result.value.map((g) => [g.id, g.coachName ? "give" : "delete"] as const),
            ),
          );
        } else {
          setError(errorMessage(result.error));
        }
      });
    }
  }

  function confirm() {
    startTransition(async () => {
      const result = await deleteOrganizationAction(organizationId, fates);
      // Success redirects to the start page.
      if (!result.ok) {
        setError(errorMessage(result.error));
      }
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger
        render={
          <Button variant="destructive">
            <Trash2Icon data-icon="inline-start" />
            {t("deleteOrganization")}
          </Button>
        }
      />
      <AlertDialogContent className="sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("deleteTitle", { name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {groups !== null && groups.length === 0 ? t("deleteNoGroups") : t("deleteText")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {groups === null ? (
          !error && <p className="text-sm text-muted-foreground">{tc("loading")}</p>
        ) : (
          <ul className="grid max-h-[50vh] gap-3 overflow-y-auto">
            {groups.map((group) => (
              <li key={group.id}>
                <fieldset className="grid gap-2 rounded-lg p-3 ring-1 ring-foreground/10">
                  <legend className="sr-only">{t("fateLabel", { name: group.name })}</legend>
                  <span aria-hidden className="font-medium">
                    {group.name}
                  </span>
                  <GroupFateChoice
                    idPrefix={`${id}-${group.id}`}
                    coachName={group.coachName}
                    value={fates[group.id] ?? "delete"}
                    onChange={(fate) => setFates((current) => ({ ...current, [group.id]: fate }))}
                  />
                </fieldset>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
          <Button variant="destructive" onClick={confirm} disabled={pending || groups === null}>
            {pending && groups !== null ? tc("deleting") : tc("delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Delete the group, or give it to its coach (offered only when it has one). */
export function GroupFateChoice({
  idPrefix,
  coachName,
  value,
  onChange,
}: {
  idPrefix: string;
  coachName: string | null;
  value: Fate;
  onChange: (fate: Fate) => void;
}) {
  const t = useTranslations("Organizations");
  if (!coachName) {
    return <p className="text-sm text-muted-foreground">{t("fateNoCoach")}</p>;
  }
  return (
    <RadioGroup value={value} onValueChange={(next) => onChange(next as Fate)}>
      <Label htmlFor={`${idPrefix}-give`} className="font-normal">
        <RadioGroupItem id={`${idPrefix}-give`} value="give" />
        {t("fateGive", { name: coachName })}
      </Label>
      <Label htmlFor={`${idPrefix}-delete`} className="font-normal">
        <RadioGroupItem id={`${idPrefix}-delete`} value="delete" />
        {t("fateDelete")}
      </Label>
    </RadioGroup>
  );
}
