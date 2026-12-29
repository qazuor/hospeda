import { PermissionEnum, PostUpdateInputSchema } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { useMemo } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { RevalidateEntityButton } from '@/components/RevalidateEntityButton';
import { ContentStatePanel } from '@/features/content/components/ContentStatePanel';
import { TranslationSection } from '@/features/content/components/TranslationSection';
import { PostQualityScore } from '@/features/posts/components/PostQualityScore';
import { usePostPage } from '@/features/posts/hooks/usePostPage';
import { createUploadHandler, useMediaUpload } from '@/hooks/use-media-upload';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

/**
 * Post Edit Route Configuration
 */
export const Route = createFileRoute('/_authed/contenido/blog/$id_/edit')({
    component: PostEditPage,
    loader: async ({ params }) => ({ postId: params.id }),
    errorComponent: createErrorComponent('Post'),
    pendingComponent: createPendingComponent()
});

/**
 * Post Edit Page Component
 *
 * Wires featured-image and gallery fields to the admin media upload API.
 */
function PostEditPage() {
    const { id } = Route.useParams();
    // Use the hook at the top level
    const entityData = usePostPage(id);

    // Media upload/delete hooks for the post media fields.
    const { uploadEntityImage, deleteImage } = useMediaUpload();

    /**
     * Field handlers for the post media fields.
     * - featured image: POST /api/v1/admin/media/upload with role=featured
     * - gallery: POST /api/v1/admin/media/upload with role=gallery
     * - onDelete: calls DELETE /api/v1/admin/media?publicId=... for Cloudinary assets.
     *   Non-Cloudinary URLs are handled by GalleryField without calling this.
     */
    const mediaFieldHandlers = useMemo(
        () => ({
            'media.featuredImage': {
                onUpload: createUploadHandler({
                    entityType: 'post',
                    entityId: id,
                    role: 'featured',
                    onUpload: (input) => uploadEntityImage.mutateAsync(input)
                })
            },
            'media.gallery': {
                onUpload: createUploadHandler({
                    entityType: 'post',
                    entityId: id,
                    role: 'gallery',
                    onUpload: (input) => uploadEntityImage.mutateAsync(input)
                }),
                onDelete: async (publicId: string) => {
                    await deleteImage.mutateAsync({ publicId });
                }
            }
        }),
        [id, uploadEntityImage, deleteImage]
    );

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.POST_UPDATE]}>
            <div className="space-y-4">
                <div className="flex justify-end">
                    <RevalidateEntityButton
                        entityType="post"
                        entityId={id}
                    />
                </div>
                {entityData.entity && (
                    <ContentStatePanel
                        entityType="post"
                        entityId={id}
                        entityName={(entityData.entity as { title?: string }).title ?? ''}
                        visibility={(entityData.entity as { visibility?: string }).visibility}
                        moderationState={
                            (entityData.entity as { moderationState?: string }).moderationState
                        }
                        lifecycleState={
                            (entityData.entity as { lifecycleState?: string }).lifecycleState
                        }
                    />
                )}
                <EntityPageBase
                    entityType="post"
                    entityId={id}
                    initialMode="edit"
                    entityData={entityData}
                    zodSchema={PostUpdateInputSchema}
                    qualityScore={({ isReduced }) => <PostQualityScore compact={isReduced} />}
                >
                    <EntityEditContent
                        entityType="post"
                        fieldHandlers={mediaFieldHandlers}
                    />
                    {entityData.entity && (
                        <TranslationSection
                            entityType="post"
                            entityId={id}
                            entity={entityData.entity as Record<string, unknown>}
                        />
                    )}
                </EntityPageBase>
            </div>
        </RoutePermissionGuard>
    );
}
