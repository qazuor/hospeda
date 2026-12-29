/**
 * Experience edit page — allows admins to update an existing experience listing.
 *
 * Uses `EntityPageBase` in edit mode with `EntityEditContent` (flat layout).
 * Gate-protected by EXPERIENCE_EDIT_ALL.
 *
 * Mirrors the venue edit page pattern (SPEC-240 T-028).
 *
 * HOS-382: the `media.featuredImage` / `media.gallery` field handlers were
 * removed. Those fields used to buffer uploads into a `media` object on
 * PATCH, but the `media` JSONB column was dropped (HOS-372) and the update
 * schema silently strips that key — every photo uploaded through this form
 * was orphaned in Cloudinary with no DB row. Photos are now managed via the
 * dedicated Gallery tab (`/catalogo/experiencias/:id/gallery`, `ListingGalleryManager`),
 * reachable from the `PageTabs` bar below, mirroring accommodations.
 */

import { ExperienceUpdateInputSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { FaqManager } from '@/components/faqs/FaqManager';
import { experienceTabs, PageTabs } from '@/components/layout/PageTabs';
import { RevalidateEntityButton } from '@/components/RevalidateEntityButton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui-wrapped';
import { TranslationSection } from '@/features/content/components/TranslationSection';
import { useExperiencePage } from '@/features/experience';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

/** Route configuration for the experience edit page. */
export const Route = createFileRoute('/_authed/catalogo/experiencias/$id_/edit')({
    component: ExperienceEditPage,
    loader: async ({ params }) => ({ experienceId: params.id }),
    errorComponent: createErrorComponent('Experience'),
    pendingComponent: createPendingComponent()
});

/**
 * Edit page for an existing experience listing.
 * Includes the main edit form (flat) and a FAQs sub-tab for managing FAQs
 * alongside editing the entity fields.
 */
function ExperienceEditPage() {
    const { id } = Route.useParams();
    const { t } = useTranslations();
    const entityData = useExperiencePage(id);

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.EXPERIENCE_EDIT_ALL]}>
            <div className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                    <PageTabs
                        tabs={experienceTabs}
                        basePath={`/catalogo/experiencias/${id}`}
                    />
                    <RevalidateEntityButton
                        entityType="experience"
                        entityId={id}
                    />
                </div>

                <EntityPageBase
                    entityType="experience"
                    entityId={id}
                    initialMode="edit"
                    entityData={entityData}
                    zodSchema={ExperienceUpdateInputSchema}
                >
                    <Tabs defaultValue="general">
                        <TabsList>
                            <TabsTrigger value="general">
                                {t('admin-entities.experience.tabs.general')}
                            </TabsTrigger>
                            <TabsTrigger value="faqs">
                                {t('admin-entities.experience.tabs.faqs')}
                            </TabsTrigger>
                        </TabsList>

                        <TabsContent
                            value="general"
                            className="mt-4"
                        >
                            <EntityEditContent
                                entityType="experience"
                                flat
                            />
                            {/* HOS-2658: staff corrections follow the owner model (AC-30). */}
                            {entityData.entity && (
                                <div className="mt-6">
                                    <TranslationSection
                                        entityType="experience"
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
                                    entityType="experiences"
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
