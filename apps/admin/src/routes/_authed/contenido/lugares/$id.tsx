/**
 * Event Location Detail Page Route
 *
 * Displays event location information with tabs for related events.
 */

import { createFileRoute, Link } from '@tanstack/react-router';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { EntityViewContent } from '@/components/entity-pages/EntityViewContent';
import { eventLocationTabs, PageTabs } from '@/components/layout/PageTabs';
import { Button } from '@/components/ui/button';
import { useEventLocationPage } from '@/features/event-locations/hooks/useEventLocationPage';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

export const Route = createFileRoute('/_authed/contenido/lugares/$id')({
    component: EventLocationViewPage,
    loader: async ({ params }) => ({ eventLocationId: params.id }),
    errorComponent: createErrorComponent('EventLocation'),
    pendingComponent: createPendingComponent()
});

/**
 * Link from the event location record to its events.
 *
 * The old per-location events tab always rendered empty, so it became a
 * filtered deep link (HOS-4174): the events list accepts `locationId` and
 * shows only the events held at this location.
 */
export function EventLocationRelatedLists({ id }: { readonly id: string }) {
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
                    search={{ locationId: id }}
                >
                    {t('admin-pages.eventLocations.related.events')}
                </Link>
            </Button>
        </div>
    );
}

function EventLocationViewPage() {
    const { id } = Route.useParams();
    // Use the hook at the top level
    const entityData = useEventLocationPage(id);

    return (
        <div className="space-y-4">
            <PageTabs
                tabs={eventLocationTabs}
                basePath={`/contenido/lugares/${id}`}
            />

            <EventLocationRelatedLists id={id} />

            <EntityPageBase
                entityType="event-location"
                entityId={id}
                initialMode="view"
                entityData={entityData}
            >
                <EntityViewContent
                    entityType="event-location"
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
