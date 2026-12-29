/**
 * Event Detail Page Route
 *
 * Displays event information with tabs for tickets and attendees.
 */

import { createFileRoute, notFound } from '@tanstack/react-router';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { EntityViewContent } from '@/components/entity-pages/EntityViewContent';
import { eventTabs, PageTabs } from '@/components/layout/PageTabs';
import { EventQualityScore } from '@/features/events/components/EventQualityScore';
import { useEventPage } from '@/features/events/hooks/useEventPage';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

export const Route = createFileRoute('/_authed/events/$id')({
    component: EventViewPage,
    loader: async ({ params }) => {
        // Retired static list addresses would otherwise be treated as event IDs.
        if (params.id === 'locations' || params.id === 'organizers') throw notFound();
        return { eventId: params.id };
    },
    errorComponent: createErrorComponent('Event'),
    pendingComponent: createPendingComponent()
});

function EventViewPage() {
    const { id } = Route.useParams();
    // Use the hook at the top level
    const entityData = useEventPage(id);

    return (
        <div className="space-y-4">
            <PageTabs
                tabs={eventTabs}
                basePath={`/events/${id}`}
            />

            <EntityPageBase
                entityType="event"
                entityId={id}
                initialMode="view"
                entityData={entityData}
                qualityScore={({ isReduced }) => <EventQualityScore compact={isReduced} />}
            >
                <EntityViewContent
                    entityType="event"
                    entityId={id}
                    sections={entityData.sections}
                    entity={entityData.entity || {}}
                    userPermissions={entityData.userPermissions}
                />
            </EntityPageBase>
        </div>
    );
}
