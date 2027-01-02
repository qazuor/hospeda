import { createFileRoute } from '@tanstack/react-router';
import { SeoEditor } from '@/components/seo/SeoEditor';
import {
    buildSeoLocaleFallbacks,
    buildSeoPreviewUrl,
    SEO_DEFAULT_LOCALE
} from '@/components/seo/seo-editor.utils';
import { env } from '@/env';
import { DestinationSubTabLayout } from '@/features/destinations/components/DestinationSubTabLayout';
import {
    useDestinationQuery,
    useUpdateDestinationMutation
} from '@/features/destinations/hooks/useDestinationQuery';
import { useTranslations } from '@/hooks/use-translations';
import { describeError } from '@/lib/errors';

export const Route = createFileRoute('/_authed/catalogo/destinos/$id_/seo')({
    component: DestinationSeoPage
});

function DestinationSeoPage() {
    const { id } = Route.useParams();
    const { t } = useTranslations();
    const { data: destination, isLoading } = useDestinationQuery(id);
    const updateDestination = useUpdateDestinationMutation(id);

    const previewUrl = buildSeoPreviewUrl({
        siteUrl: env.VITE_SITE_URL,
        locale: SEO_DEFAULT_LOCALE,
        pathSegment: 'destinos',
        slug: destination?.slug
    });

    return (
        <DestinationSubTabLayout
            destinationId={id}
            entityName={destination?.name}
        >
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
                    seo={destination?.seo}
                    fallbackTitle={destination?.name ?? ''}
                    fallbackDescription={destination?.summary ?? ''}
                    previewUrl={previewUrl}
                    isSaving={updateDestination.isPending}
                    saveError={
                        updateDestination.error
                            ? describeError({
                                  error: updateDestination.error,
                                  t,
                                  fallback: t('error.form.save-failed')
                              })
                            : undefined
                    }
                    onSave={(seo) => updateDestination.mutateAsync({ seo })}
                    translations={{
                        seoI18n: destination?.seoI18n,
                        fallbacks: buildSeoLocaleFallbacks({
                            siteUrl: env.VITE_SITE_URL,
                            pathSegment: 'destinos',
                            slug: destination?.slug,
                            title: destination?.name,
                            titleI18n: destination?.nameI18n,
                            description: destination?.summary,
                            descriptionI18n: destination?.summaryI18n
                        }),
                        onSave: (seoI18n) => updateDestination.mutateAsync({ seoI18n })
                    }}
                />
            )}
        </DestinationSubTabLayout>
    );
}
