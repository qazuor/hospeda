import type { AiListingSearchVertical } from '@repo/schemas';
import { experiencesApi, venueApi } from '@/lib/api/endpoints';
import { toExperienceCardProps, toVenueCardProps } from '@/lib/api/transforms';
import { resolveExperiencePriceDisplay } from '@/lib/experience/price-display';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import {
    readExperienceListingQuery,
    readVenueListingQuery
} from '@/lib/listing/public-listing-query';
import { ENTITY_PUBLIC_PATHS } from '@/lib/seo/entity-public-urls';
import { buildUrl } from '@/lib/urls';

/** Presentation data for one compact search result. */
export interface ListingPreviewItem {
    readonly href: string;
    readonly name: string;
    readonly detail: string;
    readonly imageUrl: string | null;
    readonly fallbackImageUrl: string;
}

function toPreviewItem({
    item,
    vertical,
    locale
}: {
    readonly item: Record<string, unknown>;
    readonly vertical: AiListingSearchVertical;
    readonly locale: SupportedLocale;
}): ListingPreviewItem {
    const { t } = createTranslations(locale);
    const card =
        vertical === 'venue'
            ? toVenueCardProps({ item, locale })
            : toExperienceCardProps({ item, locale });
    let detail: string;
    if ('priceRange' in card) {
        detail = t(`venue.types.${card.type}`, card.type);
    } else {
        const price = resolveExperiencePriceDisplay(card);
        if (price.kind === 'on-request') {
            detail = t('experience.priceOnRequest');
        } else {
            const amount = formatPrice({ amount: price.cents / 100, currency: 'ARS', locale });
            const unit = card.priceUnit ? t(`experience.priceUnit.${card.priceUnit}`) : '';
            detail = [t('experience.priceFrom'), amount, unit].filter(Boolean).join(' ');
        }
    }
    return {
        href: buildUrl({ locale, path: ENTITY_PUBLIC_PATHS[vertical](card.slug) }),
        name: card.name,
        detail,
        imageUrl: card.featuredImage?.url || null,
        fallbackImageUrl:
            vertical === 'venue'
                ? '/assets/images/placeholder-venue.svg'
                : '/assets/images/placeholder-experience.svg'
    };
}

/** Reads the exact destination page's public list request and keeps its first three rows in order. */
export async function loadListingPreview({
    href,
    vertical,
    locale
}: {
    readonly href: string;
    readonly vertical: AiListingSearchVertical;
    readonly locale: SupportedLocale;
}): Promise<{ readonly items: readonly ListingPreviewItem[] } | null> {
    // Keep the same page size as SSR as well as its filters and sort.
    const url = new URL(href, window.location.origin);
    const result =
        vertical === 'venue'
            ? await venueApi.list(readVenueListingQuery({ url }).query)
            : await experiencesApi.list(readExperienceListingQuery({ url }).query);
    if (!result.ok) return null;
    return {
        items: result.data.items.slice(0, 3).map((item) =>
            toPreviewItem({
                item: { ...item },
                vertical,
                locale
            })
        )
    };
}
