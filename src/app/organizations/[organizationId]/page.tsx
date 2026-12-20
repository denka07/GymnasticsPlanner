import { PencilIcon, PlusIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Suspense } from "react";

import {
  createOrganizationGroupAction,
  renameOrganizationAction,
} from "@/app/organization-actions";
import { MembersPanel } from "@/components/organization/members-panel";
import {
  DeleteOrganizationDialog,
  LeaveOrganizationButton,
} from "@/components/organization/organization-dialogs";
import { PageLoading, PageShell } from "@/components/page-shell";
import { NameDialog } from "@/components/plan/name-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getOrganization } from "@/lib/data/organizations";

export default function OrganizationPage({
  params,
}: PageProps<"/organizations/[organizationId]">) {
  return (
    <Suspense fallback={<PageLoading />}>
      <OrganizationContent params={params} />
    </Suspense>
  );
}

async function OrganizationContent({
  params,
}: {
  params: PageProps<"/organizations/[organizationId]">["params"];
}) {
  const { organizationId } = await params;
  // Members only: everyone else gets notFound().
  const organization = await getOrganization(organizationId);
  const t = await getTranslations();
  const { me } = organization;

  return (
    <PageShell crumbs={[{ label: organization.name }]}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <h1 className="min-w-0 font-heading text-[1.75rem] leading-tight font-semibold tracking-tight break-words">
            {organization.name}
          </h1>
          <div className="flex flex-wrap items-center gap-1.5">
            {me.isCoach && <Badge variant="outline">{t("Organizations.roles.coach")}</Badge>}
            {me.isAdmin && <Badge variant="outline">{t("Organizations.roles.admin")}</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {me.isAdmin && (
            <NameDialog
              trigger={
                <Button variant="outline">
                  <PencilIcon data-icon="inline-start" />
                  {t("Common.rename")}
                </Button>
              }
              title={t("Organizations.renameTitle")}
              label={t("Organizations.nameLabel")}
              initialName={organization.name}
              submitLabel={t("Common.save")}
              action={renameOrganizationAction.bind(null, organization.id)}
            />
          )}
          <LeaveOrganizationButton organizationId={organization.id} name={organization.name} />
          {me.isAdmin && (
            <DeleteOrganizationDialog organizationId={organization.id} name={organization.name} />
          )}
        </div>
      </div>

      <section aria-labelledby="groups-heading" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-1">
            <h2 id="groups-heading" className="font-heading text-xl font-semibold">
              {t("Organizations.groupsHeading")}
            </h2>
            {!me.isAdmin && (
              <p className="text-sm text-muted-foreground">{t("Organizations.groupsIntro")}</p>
            )}
          </div>
          {me.isCoach && (
            <NameDialog
              trigger={
                <Button>
                  <PlusIcon data-icon="inline-start" />
                  {t("Organizations.newGroup")}
                </Button>
              }
              title={t("Organizations.newGroupTitle", { name: organization.name })}
              label={t("Groups.nameLabel")}
              placeholder={t("Groups.namePlaceholder")}
              submitLabel={t("Common.create")}
              action={createOrganizationGroupAction.bind(null, organization.id)}
            />
          )}
        </div>
        {organization.groups.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
            {t("Organizations.noGroups")}
          </p>
        ) : (
          <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
            {organization.groups.map((group) => (
              <li key={group.id} className="hover:bg-muted">
                <Link
                  href={`/groups/${group.id}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3"
                >
                  <span className="font-medium">{group.name}</span>
                  <span className="text-base text-muted-foreground">
                    {group.coachName
                      ? t("Organizations.coachLine", { name: group.coachName })
                      : t("Organizations.noCoach")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <MembersPanel
        organizationId={organization.id}
        members={organization.members}
        myMembershipId={me.id}
        isAdmin={me.isAdmin}
      />
    </PageShell>
  );
}
