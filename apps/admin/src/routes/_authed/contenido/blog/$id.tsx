/**
 * Post Detail Page Route
 *
 * Displays post content with tabs for SEO and sponsorship.
 */

import { createFileRoute } from '@tanstack/react-router';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { EntityViewContent } from '@/components/entity-pages/EntityViewContent';
import { Breadcrumbs } from '@/components/layout/Breadcrumbs';
import { PageTabs, postTabs } from '@/components/layout/PageTabs';
import { PostQualityScore } from '@/features/posts/components/PostQualityScore';
import { usePostPage } from '@/features/posts/hooks/usePostPage';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

export const Route = createFileRoute('/_authed/contenido/blog/$id')({
    component: PostViewPage,
    loader: async ({ params }) => ({ postId: params.id }),
    errorComponent: createErrorComponent('Post'),
    pendingComponent: createPendingComponent()
});

function PostViewPage() {
    const { id } = Route.useParams();
    // Use the hook at the top level
    const entityData = usePostPage(id);

    return (
        <div className="space-y-4">
            <Breadcrumbs entityContext={{ name: entityData.entity?.title, type: 'post' }} />
            <PageTabs
                tabs={postTabs}
                basePath={`/contenido/blog/${id}`}
            />

            <EntityPageBase
                entityType="post"
                entityId={id}
                initialMode="view"
                entityData={entityData}
                qualityScore={({ isReduced }) => <PostQualityScore compact={isReduced} />}
            >
                <EntityViewContent
                    entityType="post"
                    entityId={id}
                    sections={entityData.sections}
                    entity={entityData.entity || {}}
                    userPermissions={entityData.userPermissions}
                />
            </EntityPageBase>
        </div>
    );
}
