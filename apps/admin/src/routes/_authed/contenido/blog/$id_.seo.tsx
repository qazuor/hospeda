import { createFileRoute } from '@tanstack/react-router';
import { PageTabs, postTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { SeoEditor } from '@/components/seo/SeoEditor';
import {
    buildSeoLocaleFallbacks,
    buildSeoPreviewUrl,
    SEO_DEFAULT_LOCALE
} from '@/components/seo/seo-editor.utils';
import { env } from '@/env';
import { usePostQuery, useUpdatePostMutation } from '@/features/posts/hooks/usePostQuery';
import { useTranslations } from '@/hooks/use-translations';
import { describeError } from '@/lib/errors';

export const Route = createFileRoute('/_authed/contenido/blog/$id_/seo')({
    component: PostSeoPage
});

function PostSeoPage() {
    const { id } = Route.useParams();
    const { t } = useTranslations();
    const { data: post, isLoading } = usePostQuery(id);
    const updatePost = useUpdatePostMutation(id);

    const previewUrl = buildSeoPreviewUrl({
        siteUrl: env.VITE_SITE_URL,
        locale: SEO_DEFAULT_LOCALE,
        pathSegment: 'publicaciones',
        slug: post?.slug
    });

    return (
        <SidebarPageLayout titleKey="admin-pages.titles.postsView">
            <div className="space-y-4">
                <PageTabs
                    tabs={postTabs}
                    basePath={`/contenido/blog/${id}`}
                />

                {isLoading ? (
                    <div className="rounded-lg border bg-card p-6">
                        <div className="space-y-4">
                            <div className="h-6 w-32 animate-pulse rounded bg-muted" />
                            <div className="h-32 animate-pulse rounded bg-muted" />
                            <div className="h-24 animate-pulse rounded bg-muted" />
                        </div>
                    </div>
                ) : (
                    <SeoEditor
                        seo={post?.seo}
                        fallbackTitle={post?.title ?? ''}
                        fallbackDescription={post?.summary ?? ''}
                        previewUrl={previewUrl}
                        isSaving={updatePost.isPending}
                        saveError={
                            updatePost.error
                                ? describeError({
                                      error: updatePost.error,
                                      t,
                                      fallback: t('error.form.save-failed')
                                  })
                                : undefined
                        }
                        onSave={(seo) => updatePost.mutateAsync({ seo })}
                        translations={{
                            seoI18n: post?.seoI18n,
                            fallbacks: buildSeoLocaleFallbacks({
                                siteUrl: env.VITE_SITE_URL,
                                pathSegment: 'publicaciones',
                                slug: post?.slug,
                                title: post?.title,
                                titleI18n: post?.titleI18n,
                                description: post?.summary,
                                descriptionI18n: post?.summaryI18n
                            }),
                            onSave: (seoI18n) => updatePost.mutateAsync({ seoI18n })
                        }}
                    />
                )}
            </div>
        </SidebarPageLayout>
    );
}
