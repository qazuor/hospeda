/**
 * The preview of the saved plan of an open conversion (HOS-55, U13.15), with what keeps it from
 * being shown and whether the listings changed after it was saved.
 */
import type { ConversionAdminDetail } from '@repo/schemas';
import { useId } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { readApiRefusal } from '@/lib/errors';
import type { ConversionListingData } from '../hooks/useConversionListings';
import type { useConversionPreviewQuery } from '../hooks/useConversions';
import { ConversionPreview } from './ConversionPreview';

const ROOT = 'admin-pages.accommodationConversions';
const WARNING_CLASS = 'rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm';

type PreviewQuery = ReturnType<typeof useConversionPreviewQuery>;

/** What was read on this visit and is still good. */
export function readFreshPreview(query: PreviewQuery) {
    return query.isFetchedAfterMount && !query.error ? query.data : undefined;
}

/** Nothing is shown of a conversion without a saved plan beyond saying so. */
export function ConversionPreviewSection({
    detail,
    query,
    isRefreshing,
    listings
}: {
    readonly detail: ConversionAdminDetail;
    readonly query: PreviewQuery;
    /** The conversion is being read again: its hash may be the one of the previous plan. */
    readonly isRefreshing: boolean;
    readonly listings: ReadonlyMap<string, ConversionListingData> | null;
}) {
    const { t } = useTranslations();
    const titleId = useId();
    const data = readFreshPreview(query);
    const { error, isFetching, refetch } = query;
    const target = detail.listings.find(({ isTarget }) => isTarget);
    // Told with or without a saved plan: it is about the listings themselves.
    const isDraftTarget =
        target?.publicationStatus === 'DRAFT' &&
        detail.listings.some(
            ({ isTarget, publicationStatus }) =>
                !isTarget &&
                // Down for lack of coverage is still published for its owner.
                ['PUBLISHED', 'UNPUBLISHED_BY_BILLING'].includes(publicationStatus)
        );

    return (
        <section
            aria-labelledby={titleId}
            className="space-y-3"
        >
            <h2
                id={titleId}
                className="font-semibold text-xl"
            >
                {t(`${ROOT}.preview.title`)}
            </h2>
            {isDraftTarget && target ? (
                <p className={WARNING_CLASS}>
                    {t(`${ROOT}.notices.draftTarget`, { name: target.name })}
                </p>
            ) : null}
            {detail.plan === null ? (
                <p className="text-muted-foreground text-sm">{t(`${ROOT}.preview.noPlan`)}</p>
            ) : null}
            {detail.plan !== null && !data && !error ? <p>{t(`${ROOT}.loading`)}</p> : null}
            {detail.planHash !== null &&
            data &&
            !isFetching &&
            !isRefreshing &&
            data.planHash !== detail.planHash ? (
                <p
                    role="alert"
                    className={WARNING_CLASS}
                >
                    {t(`${ROOT}.notices.hashChanged`)}
                </p>
            ) : null}
            {error ? (
                <div className={`space-y-2 ${WARNING_CLASS}`}>
                    <p role="alert">
                        {t(
                            `${ROOT}.notices.${readApiRefusal(error)?.status === 409 ? 'planOutdated' : 'previewFailed'}`
                        )}
                    </p>
                    {readApiRefusal(error)?.status === 409 ? null : (
                        <button
                            type="button"
                            className="underline"
                            disabled={isFetching}
                            onClick={() => void refetch()}
                        >
                            {t(`${ROOT}.retry`)}
                        </button>
                    )}
                </div>
            ) : null}
            {data && detail.plan !== null ? (
                <ConversionPreview
                    detail={detail}
                    preview={data.preview}
                    listings={listings}
                />
            ) : null}
        </section>
    );
}
