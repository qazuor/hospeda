import { createFileRoute } from '@tanstack/react-router';
import { eventTabs, PageTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { SeoEditor } from '@/components/seo/SeoEditor';
import {
    buildSeoLocaleFallbacks,
    buildSeoPreviewUrl,
    SEO_DEFAULT_LOCALE
} from '@/components/seo/seo-editor.utils';
import { env } from '@/env';
import { useEventQuery, useUpdateEventMutation } from '@/features/events/hooks/useEventQuery';
import { useTranslations } from '@/hooks/use-translations';
import { describeError } from '@/lib/errors';

export const Route = createFileRoute('/_authed/contenido/eventos/$id_/seo')({
    component: EventSeoPage
});

function EventSeoPage() {
    const { id } = Route.useParams();
    const { t } = useTranslations();
    const { data: event, isLoading } = useEventQuery(id);
    const updateEvent = useUpdateEventMutation(id);

    const previewUrl = buildSeoPreviewUrl({
        siteUrl: env.VITE_SITE_URL,
        locale: SEO_DEFAULT_LOCALE,
        pathSegment: 'eventos',
        slug: event?.slug
    });

    return (
        <SidebarPageLayout titleKey="admin-pages.titles.eventsView">
            <div className="space-y-4">
                <PageTabs
                    tabs={eventTabs}
                    basePath={`/contenido/eventos/${id}`}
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
                        seo={event?.seo}
                        fallbackTitle={event?.name ?? ''}
                        fallbackDescription={event?.summary ?? ''}
                        previewUrl={previewUrl}
                        isSaving={updateEvent.isPending}
                        saveError={
                            updateEvent.error
                                ? describeError({
                                      error: updateEvent.error,
                                      t,
                                      fallback: t('error.form.save-failed')
                                  })
                                : undefined
                        }
                        onSave={(seo) => updateEvent.mutateAsync({ seo })}
                        translations={{
                            seoI18n: event?.seoI18n,
                            fallbacks: buildSeoLocaleFallbacks({
                                siteUrl: env.VITE_SITE_URL,
                                pathSegment: 'eventos',
                                slug: event?.slug,
                                title: event?.name,
                                titleI18n: event?.nameI18n,
                                description: event?.summary,
                                descriptionI18n: event?.summaryI18n
                            }),
                            onSave: (seoI18n) => updateEvent.mutateAsync({ seoI18n })
                        }}
                    />
                )}
            </div>
        </SidebarPageLayout>
    );
}
