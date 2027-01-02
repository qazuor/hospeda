/**
 * Experience view page — displays a single experience listing with:
 *  - General fields via EntityViewContent (flat mode)
 *  - FAQs sub-tab (FaqManager, experiences entity type)
 *  - Link to full review moderation via PageTabs
 *  - Assign-owner action (OwnerSelect + useAssignExperienceOwnerMutation)
 *  - Purge action at the owner's request (action 23, ListingPurgeOnRequestCard);
 *    the panel has no other listing delete or restore (HOS-1477, AC:V6:25)
 *
 * Mirrors the venue view page pattern (SPEC-240 T-028).
 */

import { PermissionEnum, type PublicationStatusEnum } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { EntityViewContent } from '@/components/entity-pages/EntityViewContent';
import { FaqManager } from '@/components/faqs/FaqManager';
import { experienceTabs, PageTabs } from '@/components/layout/PageTabs';
import { OwnerSelect } from '@/components/selects/OwnerSelect';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui-wrapped';
import { useAssignExperienceOwnerMutation, useExperiencePage } from '@/features/experience';
import { ExperienceQualityScore } from '@/features/experience/components/ExperienceQualityScore';
import { DisableExternalReputationButton } from '@/features/listing/components/DisableExternalReputationButton';
import { ListingModerationCard } from '@/features/listing/components/ListingModerationCard';
import { ListingPurgeOnRequestCard } from '@/features/listing/components/ListingPurgeOnRequestCard';
import { canEditListing } from '@/features/listing/config/listing-moderation-actions';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

/** Route configuration for the experience view page. */
export const Route = createFileRoute('/_authed/catalogo/experiencias/$id')({
    component: ExperienceViewPage,
    loader: async ({ params }) => ({ experienceId: params.id }),
    errorComponent: createErrorComponent('Experience'),
    pendingComponent: createPendingComponent()
});

// ---------------------------------------------------------------------------
// Assign-owner panel
// ---------------------------------------------------------------------------

/**
 * Inline assign-owner panel shown at the top of the view page.
 *
 * @param experienceId - UUID of the experience entity
 * @param currentOwnerId - Currently assigned owner UUID (if any)
 */
function ExperienceAssignOwner({
    experienceId,
    currentOwnerId
}: {
    readonly experienceId: string;
    readonly currentOwnerId?: string | null;
}) {
    const { t } = useTranslations();
    const [selectedOwnerId, setSelectedOwnerId] = useState<string | undefined>(
        currentOwnerId ?? undefined
    );
    const assignMutation = useAssignExperienceOwnerMutation();

    const handleAssign = () => {
        if (!selectedOwnerId) return;
        assignMutation.mutate({ id: experienceId, ownerId: selectedOwnerId });
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="font-medium text-sm">
                    {t('admin-entities.experience.assignOwner.title')}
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
                        : t('admin-entities.experience.assignOwner.button')}
                </Button>
            </CardContent>
        </Card>
    );
}

// ---------------------------------------------------------------------------
// View page
// ---------------------------------------------------------------------------

/**
 * View page for a single experience listing.
 * Displays read-only fields, a quality score, FAQs and owner management.
 */
function ExperienceViewPage() {
    const { id } = Route.useParams();
    const navigate = useNavigate();
    const { t } = useTranslations();
    const entityData = useExperiencePage(id);

    const experience = entityData.entity as
        | {
              name?: string;
              ownerId?: string | null;
              publicationStatus?: PublicationStatusEnum | null;
          }
        | undefined;

    return (
        <div className="space-y-4">
            <PageTabs
                tabs={experienceTabs}
                basePath={`/catalogo/experiencias/${id}`}
            />

            <div className="flex flex-wrap justify-end gap-2">
                {experience && (
                    <DisableExternalReputationButton
                        key={id}
                        collection="experiences"
                        id={id}
                        entityName={
                            experience.name || t('admin-common.entityRef.types.experience.unnamed')
                        }
                        permission={PermissionEnum.EXPERIENCE_EDIT_ALL}
                    />
                )}
                {/* HOS-1493 action 23: purge at the owner's request, with reason. */}
                {experience && (
                    <ListingPurgeOnRequestCard
                        vertical="experience"
                        entityId={id}
                        entityName={
                            experience.name || t('admin-common.entityRef.types.experience.unnamed')
                        }
                        onPurged={() => navigate({ to: '/catalogo/experiencias' })}
                        publicationStatus={experience?.publicationStatus}
                    />
                )}
            </div>

            {/* HOS-686 AC-26 + HOS-1684: the listing's publication state and its
                moderation by action, with reason (`POST /:id/moderate`). */}
            {experience && (
                <ListingModerationCard
                    vertical="experience"
                    entityId={id}
                    entityName={
                        experience.name || t('admin-common.entityRef.types.experience.unnamed')
                    }
                    publicationStatus={experience?.publicationStatus}
                />
            )}

            <ExperienceAssignOwner
                experienceId={id}
                currentOwnerId={experience?.ownerId}
            />

            <EntityPageBase
                entityType="experience"
                entityId={id}
                initialMode="view"
                qualityScore={({ isReduced }) => <ExperienceQualityScore compact={isReduced} />}
                entityData={{
                    ...entityData,
                    canEdit:
                        entityData.canEdit &&
                        canEditListing({ publicationStatus: experience?.publicationStatus })
                }}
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
                        <EntityViewContent
                            entityType="experience"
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
                                entityType="experiences"
                                parentId={id}
                            />
                        </div>
                    </TabsContent>
                </Tabs>
            </EntityPageBase>
        </div>
    );
}
