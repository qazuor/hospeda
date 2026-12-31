import type { AiSearchVertical } from '@repo/schemas';
import { accommodationsApi, experiencesApi, venueApi } from '@/lib/api/endpoints';
import {
    toAccommodationCardProps,
    toExperienceCardProps,
    toVenueCardProps
} from '@/lib/api/transforms';
import { getAccommodationTypeLabel } from '@/lib/colors';
import { resolveExperiencePriceDisplay } from '@/lib/experience/price-display';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { readAccommodationListingQuery } from '@/lib/listing/accommodation-listing-query';
import {
    readExperienceListingQuery,
    readVenueListingQuery
} from '@/lib/listing/public-listing-query';
import { ENTITY_PUBLIC_PATHS } from '@/lib/seo/entity-public-urls';
import { buildUrl } from '@/lib/urls';

/** Base origin for parsing the relative listing href; never used to fetch. */
const LISTING_ORIGIN = 'https://hospeda.invalid';

/** Presentation data for one compact search result. */
export interface ListingPreviewItem {
    readonly href: string;
    readonly name: string;
    readonly detail: string;
    readonly imageUrl: string | null;
    readonly fallbackImageUrl: string;
}

/** Result of {@link loadListingPreview}. */
export interface ListingPreviewResult {
    readonly items: readonly ListingPreviewItem[];
    /**
     * Effective "see all" URL. Equals the input href except for the accommodation
     * type fallback, where it points at the relaxed listing (without `type`).
     */
    readonly href: string;
    /**
     * Accommodation-only: the type(s) that matched nothing and were dropped for the
     * relaxed retry (HOS-3016). `null` on every other turn and for venue/experience.
     */
    readonly typeFallback: readonly string[] | null;
    /** Venue / experience: the rows come from the broader search (HOS-4510). */
    readonly broadened: boolean;
}

/** Splits a `type` search value (single value or CSV) into its enum values. */
function splitTypeParam(value: unknown): ReadonlyArray<string> {
    if (typeof value !== 'string') return [];
    return value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '');
}

function toAccommodationPreviewItem({
    item,
    locale
}: {
    readonly item: Record<string, unknown>;
    readonly locale: SupportedLocale;
}): ListingPreviewItem {
    const { t } = createTranslations(locale);
    const card = toAccommodationCardProps({ item, locale });
    let detail: string;
    if (card.price?.amount != null) {
        const amount = formatPrice({
            amount: card.price.amount,
            currency: card.price.currency,
            locale
        });
        // HOS-55: the cheapest place of a hostel may be a bed, as its card says.
        detail = [
            t('aiSearch.chat.priceFrom'),
            amount,
            t('aiSearch.chat.pricePerNight'),
            card.units?.bedLabel
        ]
            .filter(Boolean)
            .join(' ');
    } else if (card.type) {
        detail = getAccommodationTypeLabel({ type: card.type, t });
    } else {
        detail = t('aiSearch.chat.priceConsult');
    }
    return {
        href: buildUrl({ locale, path: ENTITY_PUBLIC_PATHS.accommodation(card.slug) }),
        name: card.name,
        detail,
        imageUrl: card.featuredImage.url || null,
        fallbackImageUrl: '/assets/images/placeholder-accommodation.svg'
    };
}

function toPreviewItem({
    item,
    vertical,
    locale
}: {
    readonly item: Record<string, unknown>;
    readonly vertical: AiSearchVertical;
    readonly locale: SupportedLocale;
}): ListingPreviewItem {
    const { t } = createTranslations(locale);
    if (vertical === 'accommodation') {
        return toAccommodationPreviewItem({ item, locale });
    }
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

/** Returns the href with the `type` query param dropped (HOS-3016 relaxation). */
function withoutTypeParam(href: string): string {
    const url = new URL(href, LISTING_ORIGIN);
    url.searchParams.delete('type');
    return `${url.pathname}${url.search}`;
}

/**
 * Reads the destination page's public list request and keeps its first three rows
 * in order. For accommodation, when the exact query matches nothing but asked for a
 * `type`, it retries without the type and reports the fallback (HOS-3016 / Decision B),
 * so the preview always equals the first rows of the "see all" link next to it.
 * For venue and experience, an empty result is retried once against `broadenedHref`
 * (HOS-4510). The retry is a public list query, so it spends no AI quota.
 *
 * @returns The preview rows, the effective href, and which fallback produced them
 *   (if any), or `null` when the listing request failed.
 */
export async function loadListingPreview({
    href,
    vertical,
    locale,
    broadenedHref = null
}: {
    readonly href: string;
    readonly vertical: AiSearchVertical;
    readonly locale: SupportedLocale;
    readonly broadenedHref?: string | null;
}): Promise<ListingPreviewResult | null> {
    const url = new URL(href, LISTING_ORIGIN);
    if (vertical === 'accommodation') {
        const query = readAccommodationListingQuery({ url }).query;
        const first = await accommodationsApi.list(
            query as Parameters<typeof accommodationsApi.list>[0]
        );
        if (!first.ok) return null;
        let items = first.data.items;
        let effectiveHref = href;
        let typeFallback: readonly string[] | null = null;

        const droppedTypes = splitTypeParam(query.type);
        if (items.length === 0 && droppedTypes.length > 0) {
            const relaxedHref = withoutTypeParam(href);
            const relaxed = readAccommodationListingQuery({
                url: new URL(relaxedHref, LISTING_ORIGIN)
            }).query;
            const retry = await accommodationsApi.list(
                relaxed as Parameters<typeof accommodationsApi.list>[0]
            );
            if (retry.ok && retry.data.items.length > 0) {
                items = retry.data.items;
                effectiveHref = relaxedHref;
                typeFallback = droppedTypes;
            }
        }
        return {
            items: items
                .slice(0, 3)
                .map((item) => toPreviewItem({ item: { ...item }, vertical, locale })),
            href: effectiveHref,
            typeFallback,
            broadened: false
        };
    }

    const list = (listingHref: string) => {
        const listingUrl = new URL(listingHref, LISTING_ORIGIN);
        return vertical === 'venue'
            ? venueApi.list(readVenueListingQuery({ url: listingUrl }).query)
            : experiencesApi.list(readExperienceListingQuery({ url: listingUrl }).query);
    };

    const result = await list(href);
    if (!result.ok) return null;
    let items = result.data.items;
    let effectiveHref = href;
    let broadened = false;
    if (items.length === 0 && broadenedHref !== null) {
        const retry = await list(broadenedHref);
        if (retry.ok && retry.data.items.length > 0) {
            items = retry.data.items;
            effectiveHref = broadenedHref;
            broadened = true;
        }
    }
    return {
        items: items.slice(0, 3).map((item) =>
            toPreviewItem({
                item: { ...item },
                vertical,
                locale
            })
        ),
        href: effectiveHref,
        typeFallback: null,
        broadened
    };
}
