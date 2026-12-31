/**
 * Post Gallery Tab Route (HOS-390)
 *
 * Relational-gallery counterpart of the venue gallery route, for posts.
 * The `post_media` table is the source of truth for post photos; the old
 * `media.featuredImage` / `media.gallery` fields were removed from the edit
 * form (the whole `media` section was removed from post-consolidated.config.ts).
 */

import { createFileRoute } from '@tanstack/react-router';
import { PageTabs, postTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { DetailErrorState } from '@/components/shared/DetailErrorState';
import { ContentGalleryManager } from '@/features/content-media';
import { usePostQuery } from '@/features/posts/hooks/usePostQuery';

export const Route = createFileRoute('/_authed/contenido/blog/$id_/gallery')({
    component: PostGalleryPage
});

function PostGalleryPage() {
    const { id } = Route.useParams();
    // Reuses the shared detail query cache key (also hit by the view/edit
    // routes) so navigating between tabs does not trigger a second fetch.
    //
    // This query runs IN PARALLEL with ContentGalleryManager's own media-list
    // query and can settle later. `isLoading` is threaded through as
    // `isEntityLoading` so the manager's loading gate covers BOTH — otherwise
    // the upload controls could render before `title` resolves, producing an
    // upload with no `alt` at all (there is no update-media endpoint to
    // backfill it afterwards).
    //
    // Without the entity there is no owner, name or photo limit to work with, so
    // the manager is not rendered at all (HOS-3950).
    const { data: post, isLoading: isPostLoading, error, refetch } = usePostQuery(id);

    return (
        <SidebarPageLayout titleKey="admin-pages.titles.postsView">
            <div className="space-y-4">
                <PageTabs
                    tabs={postTabs}
                    basePath={`/contenido/blog/${id}`}
                />

                <div className="rounded-lg border bg-card p-6">
                    {error && !post ? (
                        <DetailErrorState
                            error={error}
                            onRetry={() => void refetch()}
                        />
                    ) : (
                        <ContentGalleryManager
                            entity="post"
                            entityId={id}
                            entityName={post?.title}
                            isEntityLoading={isPostLoading}
                        />
                    )}
                </div>
            </div>
        </SidebarPageLayout>
    );
}
