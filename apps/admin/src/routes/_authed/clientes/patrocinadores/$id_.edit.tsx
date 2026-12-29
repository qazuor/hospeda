import { PermissionEnum, PostSponsorUpdateInputSchema } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { useMemo } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { useSponsorPage } from '@/features/sponsors/hooks/useSponsorPage';
import { createUploadHandler, useMediaUpload } from '@/hooks/use-media-upload';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

/**
 * Sponsor Edit Route Configuration
 */
export const Route = createFileRoute('/_authed/clientes/patrocinadores/$id_/edit')({
    component: SponsorEditPage,
    loader: async ({ params }) => ({ sponsorId: params.id }),
    errorComponent: createErrorComponent('Sponsor'),
    pendingComponent: createPendingComponent()
});

/**
 * Sponsor Edit Page Component
 */
function SponsorEditPage() {
    const { id } = Route.useParams();
    const entityData = useSponsorPage(id);
    const { uploadEntityImage } = useMediaUpload();

    const mediaFieldHandlers = useMemo(
        () => ({
            logo: {
                onUpload: createUploadHandler({
                    entityType: 'postSponsor',
                    entityId: id,
                    role: 'sponsorLogo',
                    onUpload: (input) => uploadEntityImage.mutateAsync(input)
                })
            }
        }),
        [id, uploadEntityImage]
    );

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.POST_SPONSOR_UPDATE]}>
            <EntityPageBase
                entityType="sponsor"
                entityId={id}
                initialMode="edit"
                entityData={entityData}
                zodSchema={PostSponsorUpdateInputSchema}
            >
                <EntityEditContent
                    entityType="sponsor"
                    fieldHandlers={mediaFieldHandlers}
                    flat
                />
            </EntityPageBase>
        </RoutePermissionGuard>
    );
}
