/**
 * Event Organizer Detail Page Route
 *
 * Displays event organizer information with tabs for related events and contact.
 */

import { createFileRoute, Link } from '@tanstack/react-router';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { EntityViewContent } from '@/components/entity-pages/EntityViewContent';
import { eventOrganizerTabs, PageTabs } from '@/components/layout/PageTabs';
import { Button } from '@/components/ui/button';
import { useEventOrganizerPage } from '@/features/event-organizers/hooks/useEventOrganizerPage';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

export const Route = createFileRoute('/_authed/contenido/organizadores/$id')({
    component: EventOrganizerViewPage,
    loader: async ({ params }) => ({ eventOrganizerId: params.id }),
    errorComponent: createErrorComponent('EventOrganizer'),
    pendingComponent: createPendingComponent()
});

/**
 * Link from the event organizer record to its events.
 *
 * The old per-organizer events tab always rendered empty, so it became a
 * filtered deep link (HOS-4174): the events list accepts `organizerId` and
 * shows only the events this organizer runs.
 */
export function EventOrganizerRelatedLists({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    return (
        <div className="flex flex-wrap gap-2">
            <Button
                asChild
                variant="outline"
                size="sm"
            >
                <Link
                    to={ADMIN_ROUTES.events.list}
                    search={{ organizerId: id }}
                >
                    {t('admin-pages.eventOrganizers.related.events')}
                </Link>
            </Button>
        </div>
    );
}

function EventOrganizerViewPage() {
    const { id } = Route.useParams();
    // Use the hook at the top level
    const entityData = useEventOrganizerPage(id);

    return (
        <div className="space-y-4">
            <PageTabs
                tabs={eventOrganizerTabs}
                basePath={`/contenido/organizadores/${id}`}
            />

            <EventOrganizerRelatedLists id={id} />

            <EntityPageBase
                entityType="event-organizer"
                entityId={id}
                initialMode="view"
                entityData={entityData}
            >
                <EntityViewContent
                    entityType="event-organizer"
                    entityId={id}
                    sections={entityData.sections}
                    entity={entityData.entity || {}}
                    userPermissions={entityData.userPermissions}
                    flat
                />
            </EntityPageBase>
        </div>
    );
}
