import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Suspense } from "react";

import {
  createOrganizationGroupAction,
  createOrganizationSeasonAction,
  deleteOrganizationSeasonAction,
  renameOrganizationAction,
  updateOrganizationSeasonAction,
} from "@/app/organization-actions";
import { MembersPanel } from "@/components/organization/members-panel";
import { OrganizationEventsSection } from "@/components/organization/organization-events-section";
import {
  AddGroupsDialog,
  OrganizationSeasonDialog,
} from "@/components/organization/organization-season-dialogs";
import {
  DeleteOrganizationDialog,
  LeaveOrganizationButton,
} from "@/components/organization/organization-dialogs";
import { PageLoading, PageShell } from "@/components/page-shell";
import { ConfirmDelete } from "@/components/plan/confirm-delete";
import { NameDialog } from "@/components/plan/name-dialog";
import { weekRangeText } from "@/components/plan/season-summary";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { listOrganizationEvents } from "@/lib/data/organization-events";
import {
  listOrganizationSeasons,
  type OrganizationSeasonEntry,
} from "@/lib/data/organization-seasons";
import { getOrganization } from "@/lib/data/organizations";
import { mondayToWeekInput } from "@/lib/season-weeks";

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
  const [t, organizationSeasons, organizationEvents] = await Promise.all([
    getTranslations(),
    listOrganizationSeasons(organizationId),
    listOrganizationEvents(organizationId),
  ]);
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

      <OrganizationSeasonsSection
        organizationId={organization.id}
        organizationName={organization.name}
        seasons={organizationSeasons}
        isAdmin={me.isAdmin}
      />

      <OrganizationEventsSection
        organizationId={organization.id}
        organizationName={organization.name}
        events={organizationEvents}
        isAdmin={me.isAdmin}
      />

      <MembersPanel
        organizationId={organization.id}
        members={organization.members}
        myMembershipId={me.id}
        isAdmin={me.isAdmin}
      />
    </PageShell>
  );
}

/** The organization's seasons; admins create, edit, delete and add groups to them. */
async function OrganizationSeasonsSection({
  organizationId,
  organizationName,
  seasons,
  isAdmin,
}: {
  organizationId: string;
  organizationName: string;
  seasons: OrganizationSeasonEntry[];
  isAdmin: boolean;
}) {
  const t = await getTranslations();
  const ranges = await Promise.all(
    seasons.map(async (s) => ({
      own: await weekRangeText(s),
      linked: await Promise.all(s.linked.map((l) => weekRangeText(l))),
    })),
  );
  return (
    <section aria-labelledby="organization-seasons-heading" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="organization-seasons-heading" className="font-heading text-xl font-semibold">
            {t("OrganizationSeasons.heading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("OrganizationSeasons.intro")}</p>
        </div>
        {isAdmin && (
          <OrganizationSeasonDialog
            trigger={
              <Button>
                <PlusIcon data-icon="inline-start" />
                {t("OrganizationSeasons.newSeason")}
              </Button>
            }
            title={t("OrganizationSeasons.newTitle", { name: organizationName })}
            submitLabel={t("Common.create")}
            action={createOrganizationSeasonAction.bind(null, organizationId)}
          />
        )}
      </div>
      {seasons.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          {t("OrganizationSeasons.none")}
        </p>
      ) : (
        <ul className="divide-y rounded-xl ring-1 ring-foreground/10">
          {seasons.map((season, i) => (
            <li key={season.id} aria-label={season.name} className="grid gap-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <span className="font-medium">{season.name}</span>
                  <span className="text-base text-muted-foreground">{ranges[i].own}</span>
                </div>
                {isAdmin && (
                  <div className="flex flex-wrap gap-2">
                    <AddGroupsDialog organizationSeasonId={season.id} name={season.name} />
                    <OrganizationSeasonDialog
                      trigger={
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={t("OrganizationSeasons.editFor", { name: season.name })}
                        >
                          <PencilIcon data-icon="inline-start" />
                          {t("OrganizationSeasons.edit")}
                        </Button>
                      }
                      title={t("OrganizationSeasons.editTitle", { name: season.name })}
                      submitLabel={t("Common.save")}
                      initial={{
                        name: season.name,
                        firstWeek: mondayToWeekInput(season.firstWeek),
                        lastWeek: mondayToWeekInput(season.lastWeek),
                      }}
                      action={updateOrganizationSeasonAction.bind(null, season.id)}
                    />
                    <ConfirmDelete
                      trigger={
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={t("OrganizationSeasons.deleteFor", { name: season.name })}
                        >
                          <Trash2Icon data-icon="inline-start" />
                          {t("Common.delete")}
                        </Button>
                      }
                      title={t("OrganizationSeasons.deleteTitle", { name: season.name })}
                      description={t("OrganizationSeasons.deleteText")}
                      action={deleteOrganizationSeasonAction.bind(null, season.id)}
                    />
                  </div>
                )}
              </div>
              {season.linked.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("OrganizationSeasons.noLinked")}</p>
              ) : (
                <ul className="grid gap-1">
                  {season.linked.map((l, j) => (
                    <li key={l.seasonId} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <Link href={`/seasons/${l.seasonId}`} className="underline-offset-4 hover:underline">
                        {t("OrganizationSeasons.linkedLine", { group: l.groupName, season: l.seasonName })}
                      </Link>
                      {!l.inheritsWeeks && (
                        <span className="text-sm text-muted-foreground">
                          {t("OrganizationSeasons.ownWeeks", { weeks: ranges[i].linked[j] })}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
