/**
 * Venue view page — displays a single venue listing with:
 *  - General fields via EntityViewContent (flat mode)
 *  - FAQs sub-tab (FaqManager, venues entity type)
 *  - Link to full review moderation via PageTabs
 *  - Assign-owner action (OwnerSelect + useAssignVenueOwnerMutation)
 *  - Purge action at the owner's request (action 23, ListingPurgeOnRequestCard);
 *    the panel has no other listing delete or restore (HOS-1477, AC:V6:25)
 */

import { PermissionEnum, type PublicationStatusEnum } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { EntityViewContent } from '@/components/entity-pages/EntityViewContent';
import { FaqManager } from '@/components/faqs/FaqManager';
import { PageTabs, venueTabs } from '@/components/layout/PageTabs';
import { OwnerSelect } from '@/components/selects/OwnerSelect';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui-wrapped';
import { DisableExternalReputationButton } from '@/features/listing/components/DisableExternalReputationButton';
import { ListingModerationCard } from '@/features/listing/components/ListingModerationCard';
import { ListingPurgeOnRequestCard } from '@/features/listing/components/ListingPurgeOnRequestCard';
import { canEditListing } from '@/features/listing/config/listing-moderation-actions';
import { useAssignVenueOwnerMutation, useVenuePage } from '@/features/venue';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

/** Route configuration for the venue view page. */
export const Route = createFileRoute('/_authed/catalogo/comer-y-salir/$id')({
    component: VenueViewPage,
    loader: async ({ params }) => ({ venueId: params.id }),
    errorComponent: createErrorComponent('Venue'),
    pendingComponent: createPendingComponent()
});

// ---------------------------------------------------------------------------
// Assign-owner panel
// ---------------------------------------------------------------------------

/**
 * Inline assign-owner panel shown at the top of the view page.
 *
 * @param venueId - UUID of the venue entity
 * @param currentOwnerId - Currently assigned owner UUID (if any)
 */
function VenueAssignOwner({
    venueId,
    currentOwnerId
}: {
    readonly venueId: string;
    readonly currentOwnerId?: string | null;
}) {
    const { t } = useTranslations();
    const [selectedOwnerId, setSelectedOwnerId] = useState<string | undefined>(
        currentOwnerId ?? undefined
    );
    const assignMutation = useAssignVenueOwnerMutation();

    const handleAssign = () => {
        if (!selectedOwnerId) return;
        assignMutation.mutate({ id: venueId, ownerId: selectedOwnerId });
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="font-medium text-sm">
                    {t('admin-entities.venue.assignOwner.title')}
                </CardTitle>
            </CardHeader>
            <CardContent className="flex items-end gap-3">
                <div className="flex-1">
                    <OwnerSelect
                        value={selectedOwnerId}
                        onValueChange={setSelectedOwnerId}
                    />
                </div>
                <Button
                    size="sm"
                    disabled={!selectedOwnerId || assignMutation.isPending}
                    onClick={handleAssign}
                >
                    {assignMutation.isPending
                        ? t('admin-entities.messages.saving')
                        : t('admin-entities.venue.assignOwner.button')}
                </Button>
            </CardContent>
        </Card>
    );
}

// ---------------------------------------------------------------------------
// View page
// ---------------------------------------------------------------------------

/**
 * View page for a single venue listing.
 * Displays read-only fields, FAQs and owner management.
 */
function VenueViewPage() {
    const { id } = Route.useParams();
    const navigate = useNavigate();
    const { t } = useTranslations();
    const entityData = useVenuePage(id);

    const venue = entityData.entity as
        | {
              name?: string;
              ownerId?: string | null;
              publicationStatus?: PublicationStatusEnum | null;
          }
        | undefined;

    return (
        <div className="space-y-4">
            <PageTabs
                tabs={venueTabs}
                basePath={`/catalogo/comer-y-salir/${id}`}
            />

            {/* px-6 mirrors the EntityPageBase content inset so the delete row
                and assign-owner card align with the entity card below instead of
                sitting full-bleed against the page edges. */}
            <div className="space-y-4 px-6 pt-6">
                <div className="flex flex-wrap justify-end gap-2">
                    {venue && (
                        <DisableExternalReputationButton
                            key={id}
                            collection="venues"
                            id={id}
                            entityName={
                                venue.name || t('admin-common.entityRef.types.venue.unnamed')
                            }
                            permission={PermissionEnum.VENUE_EDIT_ALL}
                        />
                    )}
                    {/* HOS-1493 action 23: purge at the owner's request, with reason. */}
                    {venue && (
                        <ListingPurgeOnRequestCard
                            vertical="venue"
                            entityId={id}
                            entityName={
                                venue.name || t('admin-common.entityRef.types.venue.unnamed')
                            }
                            onPurged={() => navigate({ to: '/catalogo/comer-y-salir' })}
                            publicationStatus={venue?.publicationStatus}
                        />
                    )}
                </div>

                {/* HOS-686 AC-26 + HOS-1684: the listing's publication state and its
                    moderation by action, with reason (`POST /:id/moderate`). */}
                {venue && (
                    <ListingModerationCard
                        vertical="venue"
                        entityId={id}
                        entityName={venue.name || t('admin-common.entityRef.types.venue.unnamed')}
                        publicationStatus={venue?.publicationStatus}
                    />
                )}

                <VenueAssignOwner
                    venueId={id}
                    currentOwnerId={venue?.ownerId}
                />
            </div>

            <EntityPageBase
                entityType="venue"
                entityId={id}
                initialMode="view"
                entityData={{
                    ...entityData,
                    canEdit:
                        entityData.canEdit &&
                        canEditListing({ publicationStatus: venue?.publicationStatus })
                }}
            >
                <Tabs defaultValue="general">
                    <TabsList>
                        <TabsTrigger value="general">
                            {t('admin-entities.venue.tabs.general')}
                        </TabsTrigger>
                        <TabsTrigger value="faqs">
                            {t('admin-entities.venue.tabs.faqs')}
                        </TabsTrigger>
                    </TabsList>

                    <TabsContent
                        value="general"
                        className="mt-4"
                    >
                        <EntityViewContent
                            entityType="venue"
                            entityId={id}
                            sections={entityData.sections}
                            entity={entityData.entity ?? {}}
                            userPermissions={entityData.userPermissions}
                            flat
                        />
                    </TabsContent>

                    <TabsContent
                        value="faqs"
                        className="mt-4"
                    >
                        <div className="rounded-lg border bg-card p-6">
                            <FaqManager
                                entityType="venues"
                                parentId={id}
                            />
                        </div>
                    </TabsContent>
                </Tabs>
            </EntityPageBase>
        </div>
    );
}
