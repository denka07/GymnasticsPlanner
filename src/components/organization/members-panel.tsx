"use client";

import { PencilIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

import {
  inviteMemberAction,
  removeMemberAction,
  updateMemberRolesAction,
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
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { MemberEntry } from "@/lib/data/organizations";

type Roles = { isCoach: boolean; isAdmin: boolean };

/**
 * The organization's members. Admins also invite people by email, change
 * roles and remove members. Every action is checked again on the server,
 * which also keeps the last admin.
 */
export function MembersPanel({
  organizationId,
  members,
  myMembershipId,
  isAdmin,
}: {
  organizationId: string;
  members: MemberEntry[];
  myMembershipId: string;
  isAdmin: boolean;
}) {
  const t = useTranslations("Organizations");
  const headingId = useId();
  const [editing, setEditing] = useState<MemberEntry | null>(null);
  const [removing, setRemoving] = useState<MemberEntry | null>(null);

  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <div className="grid gap-1">
        <h2 id={headingId} className="font-heading text-xl font-semibold">
          {t("membersHeading")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("membersIntro")}</p>
      </div>

      {isAdmin && <InviteForm organizationId={organizationId} />}

      <ul className="grid divide-y rounded-xl ring-1 ring-foreground/10">
        {members.map((member) => {
          const label = member.name ?? member.email;
          return (
            <li key={member.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <div className="grid min-w-0 flex-1 gap-0.5">
                <span className="truncate font-medium">
                  {label}
                  {member.id === myMembershipId && (
                    <span className="font-normal text-muted-foreground"> ({t("you")})</span>
                  )}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                  {member.name && <span className="truncate">{member.email}</span>}
                  {!member.signedIn && <Badge variant="secondary">{t("waiting")}</Badge>}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {member.isCoach && <Badge variant="outline">{t("roles.coach")}</Badge>}
                {member.isAdmin && <Badge variant="outline">{t("roles.admin")}</Badge>}
              </div>
              {isAdmin && (
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("editRolesFor", { name: label })}
                    title={t("editRoles")}
                    onClick={() => setEditing(member)}
                  >
                    <PencilIcon />
                  </Button>
                  {/* Admins leave with "Lämna föreningen" instead. */}
                  {member.id !== myMembershipId && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("removeFor", { name: label })}
                      title={t("removeConfirm")}
                      onClick={() => setRemoving(member)}
                    >
                      <Trash2Icon />
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {editing && <RolesDialog member={editing} onClose={() => setEditing(null)} />}
      {removing && <RemoveDialog member={removing} onClose={() => setRemoving(null)} />}
    </section>
  );
}

function RoleCheckboxes({
  idPrefix,
  roles,
  onChange,
}: {
  idPrefix: string;
  roles: Roles;
  onChange: (roles: Roles) => void;
}) {
  const t = useTranslations("Organizations");
  return (
    <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
      <legend className="sr-only">{t("rolesLabel")}</legend>
      <Label htmlFor={`${idPrefix}-coach`} className="font-normal">
        <Checkbox
          id={`${idPrefix}-coach`}
          checked={roles.isCoach}
          onCheckedChange={(checked) => onChange({ ...roles, isCoach: checked === true })}
        />
        {t("roles.coach")}
      </Label>
      <Label htmlFor={`${idPrefix}-admin`} className="font-normal">
        <Checkbox
          id={`${idPrefix}-admin`}
          checked={roles.isAdmin}
          onCheckedChange={(checked) => onChange({ ...roles, isAdmin: checked === true })}
        />
        {t("roles.admin")}
      </Label>
    </fieldset>
  );
}

function InviteForm({ organizationId }: { organizationId: string }) {
  const t = useTranslations("Organizations");
  const errorMessage = useErrorMessage();
  const formId = useId();
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<Roles>({ isCoach: true, isAdmin: false });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await inviteMemberAction(organizationId, { email, ...roles });
      if (result.ok) {
        setEmail("");
        setRoles({ isCoach: true, isAdmin: false });
        setError(null);
      } else {
        setError(errorMessage(result.error));
      }
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-2 rounded-xl p-4 ring-1 ring-foreground/10">
      <Label htmlFor={`${formId}-email`}>{t("inviteLabel")}</Label>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Input
          id={`${formId}-email`}
          type="email"
          value={email}
          placeholder={t("emailPlaceholder")}
          autoComplete="off"
          className="min-w-48 flex-1"
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${formId}-error` : `${formId}-hint`}
        />
        <RoleCheckboxes idPrefix={formId} roles={roles} onChange={setRoles} />
        <Button type="submit" disabled={pending || email.trim() === ""}>
          {t("invite")}
        </Button>
      </div>
      {error ? (
        <p id={`${formId}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p id={`${formId}-hint`} className="text-sm text-muted-foreground">
          {t("inviteHint")}
        </p>
      )}
    </form>
  );
}

function RolesDialog({ member, onClose }: { member: MemberEntry; onClose: () => void }) {
  const t = useTranslations("Organizations");
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const formId = useId();
  const [roles, setRoles] = useState<Roles>({ isCoach: member.isCoach, isAdmin: member.isAdmin });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await updateMemberRolesAction(member.id, roles);
      if (result.ok) {
        onClose();
      } else {
        setError(errorMessage(result.error));
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("rolesTitle", { name: member.name ?? member.email })}</DialogTitle>
          </DialogHeader>
          <RoleCheckboxes idPrefix={formId} roles={roles} onChange={setRoles} />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? tc("saving") : tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ member, onClose }: { member: MemberEntry; onClose: () => void }) {
  const t = useTranslations("Organizations");
  const tc = useTranslations("Common");
  const errorMessage = useErrorMessage();
  const [pending, startTransition] = useTransition();
  const label = member.name ?? member.email;

  function confirm() {
    startTransition(async () => {
      const result = await removeMemberAction(member.id);
      if (result.ok) {
        onClose();
      } else {
        toast.error(errorMessage(result.error));
      }
    });
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("removeTitle", { name: label })}</AlertDialogTitle>
          <AlertDialogDescription>
            {member.signedIn
              ? t("removeText", { name: label })
              : t("removeInvitationText", { name: member.email })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
          <Button variant="destructive" onClick={confirm} disabled={pending}>
            {pending ? tc("deleting") : t("removeConfirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
