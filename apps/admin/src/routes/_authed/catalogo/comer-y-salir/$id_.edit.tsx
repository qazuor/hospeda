/**
 * Venue edit page — allows admins to update an existing venue listing.
 *
 * Uses `EntityPageBase` in edit mode with `EntityEditContent` (flat layout).
 * Gate-protected by VENUE_EDIT_ALL.
 *
 * HOS-382: the `media.featuredImage` / `media.gallery` field handlers were
 * removed. Those fields used to buffer uploads into a `media` object on
 * PATCH, but the `media` JSONB column was dropped (HOS-372) and the update
 * schema silently strips that key — every photo uploaded through this form
 * was orphaned in Cloudinary with no DB row. Photos are now managed via the
 * dedicated Gallery tab (`/catalogo/comer-y-salir/:id/gallery`, `ListingGalleryManager`),
 * reachable from the `PageTabs` bar below, mirroring accommodations.
 */

import { PermissionEnum, VenueUpdateInputSchema } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { FaqManager } from '@/components/faqs/FaqManager';
import { PageTabs, venueTabs } from '@/components/layout/PageTabs';
import { RevalidateEntityButton } from '@/components/RevalidateEntityButton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui-wrapped';
import { TranslationSection } from '@/features/content/components/TranslationSection';
import { ListingLocationExceptionCard } from '@/features/location-exception-requests/components/ListingLocationExceptionCard';
import { useVenuePage } from '@/features/venue';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

/** Route configuration for the venue edit page. */
export const Route = createFileRoute('/_authed/catalogo/comer-y-salir/$id_/edit')({
    component: VenueEditPage,
    loader: async ({ params }) => ({ venueId: params.id }),
    errorComponent: createErrorComponent('Venue'),
    pendingComponent: createPendingComponent()
});

/**
 * Edit page for an existing venue listing.
 * Includes the main edit form (flat) and a FAQs sub-tab for managing FAQs
 * alongside editing the entity fields.
 */
function VenueEditPage() {
    const { id } = Route.useParams();
    const { t } = useTranslations();
    const entityData = useVenuePage(id);

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.VENUE_EDIT_ALL]}>
            <div className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                    <PageTabs
                        tabs={venueTabs}
                        basePath={`/catalogo/comer-y-salir/${id}`}
                    />
                    <RevalidateEntityButton
                        entityType="venue"
                        entityId={id}
                    />
                </div>

                <EntityPageBase
                    entityType="venue"
                    entityId={id}
                    initialMode="edit"
                    entityData={entityData}
                    zodSchema={VenueUpdateInputSchema}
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
                            <EntityEditContent
                                entityType="venue"
                                flat
                            />
                            {/* HOS-2192: exception in force, its history and revoke/grant. */}
                            <div className="mt-6">
                                <ListingLocationExceptionCard
                                    vertical="venues"
                                    listingId={id}
                                    listingName={
                                        (
                                            entityData.entity as
                                                | { readonly name?: string }
                                                | undefined
                                        )?.name || t('admin-common.entityRef.types.venue.unnamed')
                                    }
                                />
                            </div>
                            {/* HOS-2658: staff corrections follow the owner model (AC-30). */}
                            {entityData.entity && (
                                <div className="mt-6">
                                    <TranslationSection
                                        entityType="venue"
                                        entityId={id}
                                        entity={entityData.entity as Record<string, unknown>}
                                    />
                                </div>
                            )}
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
        </RoutePermissionGuard>
    );
}
