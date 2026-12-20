import { PlusIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Suspense } from "react";

import { createOrganizationAction } from "@/app/organization-actions";
import { createGroupAction } from "@/app/plan-actions";
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { PageShell } from "@/components/page-shell";
import { WeekView } from "@/components/start/week-view";
import { NameDialog } from "@/components/plan/name-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { listMyGroups, type GroupWithSeasons } from "@/lib/data/groups";
import { listMyOrganizations, type MyOrganization } from "@/lib/data/organizations";
import { getStartWeek } from "@/lib/data/start-week";
import { formatDayMonth, weekdayOf } from "@/lib/dates";

export default function HomePage({ searchParams }: PageProps<"/">) {
  // The session is request-time data, so the page streams in behind Suspense.
  return (
    <Suspense fallback={<Loading />}>
      <StartPage searchParams={searchParams} />
    </Suspense>
  );
}

async function StartPage({
  searchParams,
}: {
  searchParams: PageProps<"/">["searchParams"];
}) {
  const user = await getCurrentUser();
  if (!user) {
    return <SignedOut />;
  }

  const { week } = await searchParams;
  return <GroupsOverview weekParam={week} />;
}

async function GroupsOverview({ weekParam }: { weekParam: string | string[] | undefined }) {
  const t = await getTranslations();
  const [all, week, organizations] = await Promise.all([
    listMyGroups(),
    getStartWeek(weekParam),
    listMyOrganizations(),
  ]);
  const memberOf = new Set(organizations.map((o) => o.id));
  const personal = (g: GroupWithSeasons) => g.group.organizationId === null;
  const inMyOrganization = (g: GroupWithSeasons) =>
    g.group.organizationId !== null && memberOf.has(g.group.organizationId);
  const groups = all.filter((g) => personal(g) && g.isMine);
  // Others' personal groups, and groups of organizations the user is not in.
  const shared = all.filter((g) => !(personal(g) && g.isMine) && !inMyOrganization(g));

  return (
    <PageShell crumbs={[]}>
      <WeekView data={week} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-[1.75rem] leading-tight font-semibold tracking-tight">
          {t("Groups.heading")}
        </h1>
        <NameDialog
          trigger={
            <Button>
              <PlusIcon data-icon="inline-start" />
              {t("Groups.newGroup")}
            </Button>
          }
          title={t("Groups.createTitle")}
          label={t("Groups.nameLabel")}
          placeholder={t("Groups.namePlaceholder")}
          submitLabel={t("Common.create")}
          action={createGroupAction}
        />
      </div>

      {groups.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("Groups.emptyTitle")}</CardTitle>
            <CardDescription>{t("Groups.emptyText")}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map((entry) => (
            <GroupCard key={entry.group.id} entry={entry} />
          ))}
        </ul>
      )}

      <OrganizationsSection
        organizations={organizations}
        groups={all.filter(inMyOrganization)}
      />

      {shared.length > 0 && (
        <section aria-labelledby="shared-heading" className="grid gap-3">
          <h2 id="shared-heading" className="font-heading text-xl font-semibold">
            {t("Start.sharedWithMe")}
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shared.map((entry) => (
              <GroupCard key={entry.group.id} entry={entry} />
            ))}
          </ul>
        </section>
      )}
    </PageShell>
  );
}

/**
 * The user's organizations, each with the groups the user can see in it, and
 * "Ny förening".
 */
async function OrganizationsSection({
  organizations,
  groups,
}: {
  organizations: MyOrganization[];
  groups: GroupWithSeasons[];
}) {
  const t = await getTranslations();
  return (
    <section aria-labelledby="organizations-heading" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="organizations-heading" className="font-heading text-xl font-semibold">
          {t("Organizations.heading")}
        </h2>
        <NameDialog
          trigger={
            <Button variant="outline">
              <PlusIcon data-icon="inline-start" />
              {t("Organizations.newOrganization")}
            </Button>
          }
          title={t("Organizations.createTitle")}
          label={t("Organizations.nameLabel")}
          placeholder={t("Organizations.namePlaceholder")}
          submitLabel={t("Common.create")}
          action={createOrganizationAction}
        />
      </div>
      {organizations.length === 0 ? (
        <p className="text-muted-foreground">{t("Organizations.intro")}</p>
      ) : (
        organizations.map((organization) => {
          const own = groups.filter((g) => g.group.organizationId === organization.id);
          const headingId = `organization-${organization.id}`;
          return (
            <section key={organization.id} aria-labelledby={headingId} className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 id={headingId} className="font-heading text-lg font-semibold">
                  <Link href={`/organizations/${organization.id}`} className="hover:underline">
                    {organization.name}
                  </Link>
                </h3>
                {organization.isCoach && (
                  <Badge variant="outline">{t("Organizations.roles.coach")}</Badge>
                )}
                {organization.isAdmin && (
                  <Badge variant="outline">{t("Organizations.roles.admin")}</Badge>
                )}
              </div>
              {own.length === 0 ? (
                <p className="text-muted-foreground">{t("Organizations.noGroups")}</p>
              ) : (
                <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {own.map((entry) => (
                    <GroupCard key={entry.group.id} entry={entry} />
                  ))}
                </ul>
              )}
            </section>
          );
        })
      )}
    </section>
  );
}

/** A group with the seasons, and sessions shared on their own, the user can open. */
async function GroupCard({ entry }: { entry: GroupWithSeasons }) {
  const t = await getTranslations();
  const { group, seasons, sharedSessions } = entry;
  return (
    <li>
      <Card className="h-full">
        <CardHeader>
          <CardTitle>
            <Link href={`/groups/${group.id}`} className="hover:underline">
              {group.name}
            </Link>
          </CardTitle>
          {group.organizationId !== null ? (
            <CardDescription>
              {entry.ownerName
                ? t("Start.coachedBy", { name: entry.ownerName })
                : t("Start.noCoach")}
            </CardDescription>
          ) : (
            !entry.isMine &&
            entry.ownerName && (
              <CardDescription>{t("Start.sharedBy", { name: entry.ownerName })}</CardDescription>
            )
          )}
        </CardHeader>
        <CardContent>
          {seasons.length === 0 && sharedSessions.length === 0 ? (
            <p className="text-muted-foreground">{t("Groups.noSeasons")}</p>
          ) : (
            <ul className="grid gap-1">
              {seasons.map((season) => (
                <li key={season.id}>
                  <Link
                    href={`/seasons/${season.id}`}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {season.name}
                  </Link>
                </li>
              ))}
              {sharedSessions.map((session) => (
                <li key={session.id}>
                  <Link
                    href={`/sessions/${session.id}`}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {t("Start.sessionLine", {
                      date: `${t(`Weekdays.d${weekdayOf(session.date)}` as "Weekdays.d1")} ${formatDayMonth(session.date)}`,
                      season: session.seasonName,
                    })}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </li>
  );
}

async function SignedOut() {
  const t = await getTranslations();

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 px-6 py-16">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">
        {t("Home.title")}
      </h1>
      <p className="text-muted-foreground">{t("Home.intro")}</p>
      <GoogleSignInButton />
    </main>
  );
}

async function Loading() {
  const t = await getTranslations("Auth");

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <p className="text-sm text-muted-foreground">{t("loading")}</p>
    </main>
  );
}
