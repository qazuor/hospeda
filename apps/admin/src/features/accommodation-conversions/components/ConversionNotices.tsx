import type { ConversionAdminDetail, ConversionPreviewResponse } from '@repo/schemas';
import { translateAmenityName } from '@/components/entity-form/fields/entity-selects/utils/amenity-api.utils';
import { useTranslations } from '@/hooks/use-translations';
import { readApiRefusal } from '@/lib/errors';
import type { ConversionListingData } from '../hooks/useConversionListings';
import { isOpenConversion, useConversionPreviewQuery } from '../hooks/useConversions';
import { describeSourceReason } from '../utils/conversion-errors';

const ROOT = 'admin-pages.accommodationConversions';
const WARNING_CLASS = 'rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm';
const IMPEDIMENTS = [
    'CONVERSION_ADDRESS_MISMATCH',
    'CONVERSION_CURRENCY_MISMATCH',
    'CALENDAR_ALREADY_CONNECTED'
] as const;

/**
 * What the team has to know about the saved plan: what stops it, what would be lost without anybody
 * asking, and whether the listings changed after it was sent. It reads only.
 */
export function ConversionNotices({
    detail,
    isRefreshing,
    listings
}: {
    readonly detail: ConversionAdminDetail;
    /** The conversion is being read again: its hash may be the one of the previous plan. */
    readonly isRefreshing: boolean;
    readonly listings: ReadonlyMap<string, ConversionListingData> | null;
}) {
    const { t } = useTranslations();
    const isOpen = isOpenConversion(detail.status);
    const { data, error, isFetching } = useConversionPreviewQuery({
        id: detail.id,
        enabled: isOpen && detail.plan !== null
    });
    if (!isOpen) return null;

    const nameOf = (id: string) => detail.listings.find((one) => one.id === id)?.name ?? id;
    const describe = ({
        code,
        listingIds,
        details
    }: ConversionPreviewResponse['impediments'][number]): string => {
        const known = IMPEDIMENTS.find((one) => one === code);
        const text = known
            ? t(`common.apiError.${known}`)
            : (describeSourceReason({ reason: details.reason ?? code, t }) ??
              t(`${ROOT}.notices.unknownImpediment`));
        return listingIds.length > 0
            ? t(`${ROOT}.notices.about`, { text, names: listingIds.map(nameOf).join(', ') })
            : text;
    };

    const target = detail.listings.find(({ isTarget }) => isTarget);
    const hasPublishedOrigin = detail.listings.some(
        ({ isTarget, publicationStatus }) =>
            !isTarget &&
            // Down for lack of coverage is still published for its owner.
            ['PUBLISHED', 'UNPUBLISHED_BY_BILLING'].includes(publicationStatus)
    );
    const impediments = data?.preview.impediments ?? [];
    const lostAmenities = data?.preview.lost.amenityIds ?? [];
    const slugs = new Map(
        [...(listings?.values() ?? [])].flatMap(({ amenities }) =>
            amenities.map(({ id, slug }) => [id, slug] as const)
        )
    );

    return (
        <div className="space-y-3">
            {target?.publicationStatus === 'DRAFT' && hasPublishedOrigin ? (
                <p className={WARNING_CLASS}>
                    {t(`${ROOT}.notices.draftTarget`, { name: target.name })}
                </p>
            ) : null}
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
                <p
                    role="alert"
                    className={WARNING_CLASS}
                >
                    {t(
                        `${ROOT}.notices.${readApiRefusal(error)?.status === 409 ? 'planOutdated' : 'previewFailed'}`
                    )}
                </p>
            ) : null}
            {impediments.length > 0 ? (
                <div className={WARNING_CLASS}>
                    <p className="font-medium">{t(`${ROOT}.notices.impediments`)}</p>
                    <ul className="list-disc pl-5">
                        {impediments.map((impediment) => (
                            <li key={`${impediment.code}-${impediment.listingIds.join()}`}>
                                {describe(impediment)}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {lostAmenities.length > 0 ? (
                <div className={WARNING_CLASS}>
                    <p>{t(`${ROOT}.notices.lostAmenities`)}</p>
                    <ul className="list-disc pl-5">
                        {lostAmenities.map((id) => (
                            <li key={id}>{translateAmenityName(slugs.get(id) ?? id)}</li>
                        ))}
                    </ul>
                </div>
            ) : null}
        </div>
    );
}
