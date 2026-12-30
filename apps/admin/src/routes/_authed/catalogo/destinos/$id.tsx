import { createFileRoute, Link } from '@tanstack/react-router';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { EntityViewContent } from '@/components/entity-pages/EntityViewContent';
import { destinationTabs, PageTabs } from '@/components/layout/PageTabs';
import { Button } from '@/components/ui/button';
import { useDestinationPage } from '@/features/destinations/hooks/useDestinationPage';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

/**
 * Destination View Route Configuration
 */
export const Route = createFileRoute('/_authed/catalogo/destinos/$id')({
    component: DestinationViewPage,
    loader: async ({ params }) => ({ destinationId: params.id }),
    errorComponent: createErrorComponent('Destination'),
    pendingComponent: createPendingComponent()
});

/**
 * Links from the destination record to the lists that hold its related rows.
 *
 * The old per-destination tabs always rendered empty (the detail query never
 * loads those relations), so they became filtered deep links (HOS-4181). The
 * attractions catalog has no destination filter in the API — the relation lives
 * in another table — so its link opens the whole catalog instead of promising
 * a filter that does not exist.
 */
export function DestinationRelatedLists({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    return (
        <div className="flex flex-wrap gap-2">
            <Button
                asChild
                variant="outline"
                size="sm"
            >
                <Link
                    to={ADMIN_ROUTES.accommodations.list}
                    search={{ destinationId: id }}
                >
                    {t('admin-pages.destinations.related.accommodations')}
                </Link>
            </Button>
            <Button
                asChild
                variant="outline"
                size="sm"
            >
                <Link
                    to={ADMIN_ROUTES.events.list}
                    search={{ destinationId: id }}
                >
                    {t('admin-pages.destinations.related.events')}
                </Link>
            </Button>
            <Button
                asChild
                variant="outline"
                size="sm"
            >
                <Link to={ADMIN_ROUTES.attractions.list}>
                    {t('admin-pages.destinations.related.attractions')}
                </Link>
            </Button>
        </div>
    );
}

/**
 * Destination View Page Component
 */
function DestinationViewPage() {
    const { id } = Route.useParams();

    // Use the hook at the top level
    const entityData = useDestinationPage(id);

    return (
        <div className="space-y-4">
            {/* Level 3 Navigation: Page Tabs */}
            <PageTabs
                tabs={destinationTabs}
                entityId={id}
                basePath={`/catalogo/destinos/${id}`}
            />

            <DestinationRelatedLists id={id} />

            <EntityPageBase
                entityType="destination"
                entityId={id}
                initialMode="view"
                entityData={entityData}
            >
                <EntityViewContent
                    entityType="destination"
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
