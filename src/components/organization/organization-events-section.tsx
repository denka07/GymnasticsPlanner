import { PencilIcon, PlusIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { ExpandableText } from "@/components/event/expandable-text";
import { EVENT_ACCENT } from "@/components/event/event-style";
import { EventDialog } from "@/components/plan/event-dialog";
import { Button } from "@/components/ui/button";
import type { OrganizationEvent } from "@/db/schema";
import { formatDayMonthYear } from "@/lib/dates";
import { cn } from "@/lib/utils";

/**
 * The organization's events on its page. Every member sees them; admins
 * create, change and delete them here, and only here: the groups' seasons
 * show them read-only.
 */
export async function OrganizationEventsSection({
  organizationId,
  organizationName,
  events,
  isAdmin,
}: {
  organizationId: string;
  organizationName: string;
  events: OrganizationEvent[];
  isAdmin: boolean;
}) {
  const t = await getTranslations();
  const owner = { organizationId };
  return (
    <section aria-labelledby="organization-events-heading" className="grid scroll-mt-4 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="organization-events-heading" className="font-heading text-xl font-semibold">
            {t("OrganizationEvents.heading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("OrganizationEvents.intro")}</p>
        </div>
        {isAdmin && (
          <EventDialog
            owner={owner}
            trigger={
              <Button aria-label={t("OrganizationEvents.newFor", { name: organizationName })}>
                <PlusIcon data-icon="inline-start" />
                {t("OrganizationEvents.newEvent")}
              </Button>
            }
          />
        )}
      </div>
      {events.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          {t("OrganizationEvents.none")}
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {events.map((event) => (
            <li
              key={event.id}
              aria-label={event.name}
              className={cn(
                "grid content-start gap-2 rounded-xl border border-l-8 bg-card p-4",
                EVENT_ACCENT[event.type].bar,
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 font-heading text-lg font-semibold break-words">{event.name}</h3>
                {isAdmin && (
                  <EventDialog
                    owner={owner}
                    event={{
                      id: event.id,
                      name: event.name,
                      type: event.type,
                      startDate: event.startDate,
                      endDate: event.endDate,
                      description: event.description,
                    }}
                    trigger={
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={t("OrganizationEvents.editFor", { name: event.name })}
                      >
                        <PencilIcon data-icon="inline-start" />
                        {t("OrganizationEvents.edit")}
                      </Button>
                    }
                  />
                )}
              </div>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn("rounded-md px-2 py-0.5 text-sm font-medium", EVENT_ACCENT[event.type].chip)}>
                  {t(`Events.types.${event.type}`)}
                </span>
                <span className="text-muted-foreground">
                  {event.startDate === event.endDate
                    ? formatDayMonthYear(event.startDate)
                    : t("Events.dates", {
                        start: formatDayMonthYear(event.startDate),
                        end: formatDayMonthYear(event.endDate),
                      })}
                </span>
              </p>
              {event.description && <ExpandableText text={event.description} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
