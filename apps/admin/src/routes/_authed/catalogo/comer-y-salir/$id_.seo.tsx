import { createFileRoute } from '@tanstack/react-router';
import { PageTabs, venueTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { SeoEditor } from '@/components/seo/SeoEditor';
import { buildSeoPreviewUrl, SEO_DEFAULT_LOCALE } from '@/components/seo/seo-editor.utils';
import { env } from '@/env';
import { useUpdateVenueMutation, useVenueQuery } from '@/features/venue';
import { useTranslations } from '@/hooks/use-translations';
import { describeError } from '@/lib/errors';

export const Route = createFileRoute('/_authed/catalogo/comer-y-salir/$id_/seo')({
    component: VenueSeoPage
});

function VenueSeoPage() {
    const { id } = Route.useParams();
    const { t } = useTranslations();
    const { data: venue, isLoading } = useVenueQuery(id);
    const updateVenue = useUpdateVenueMutation();

    const previewUrl = buildSeoPreviewUrl({
        siteUrl: env.VITE_SITE_URL,
        locale: SEO_DEFAULT_LOCALE,
        pathSegment: 'comer-y-salir',
        slug: venue?.slug
    });

    return (
        <SidebarPageLayout titleKey="admin-pages.titles.venuesView">
            <div className="space-y-4">
                <PageTabs
                    tabs={venueTabs}
                    basePath={`/catalogo/comer-y-salir/${id}`}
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
                        seo={venue?.seo}
                        fallbackTitle={venue?.name ?? ''}
                        fallbackDescription={venue?.summary ?? ''}
                        previewUrl={previewUrl}
                        isSaving={updateVenue.isPending}
                        saveError={
                            updateVenue.error
                                ? describeError({
                                      error: updateVenue.error,
                                      t,
                                      fallback: t('error.form.save-failed')
                                  })
                                : undefined
                        }
                        onSave={(seo) =>
                            updateVenue.mutateAsync({
                                id,
                                // SEO merges per field; an empty input must explicitly clear it.
                                data: {
                                    seo: seo && {
                                        title: seo.title ?? '',
                                        description: seo.description ?? ''
                                    }
                                }
                            })
                        }
                    />
                )}
            </div>
        </SidebarPageLayout>
    );
}
