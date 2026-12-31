import {
    ACCOMMODATION_FAMILIES,
    type AccommodationPublicUnitFields,
    ExperiencePromoBadgeSchema,
    type ProtectedEffectiveSetResponse,
    UNIT_NOUNS,
    VenuePromoBadgeSchema
} from '@repo/schemas';
/**
 * Centralized API response to card component prop transformations.
 *
 * Each function takes a raw API response item (Record<string, unknown>) and
 * returns a properly typed object matching the corresponding card component's
 * props interface. Components MUST NOT consume raw API data directly.
 *
 * Pipeline: API Response (raw) → transforms.ts → Component Props (clean)
 *
 * Type definitions live in `@/data/types` (single source of truth).
 * Re-exported here for backward compatibility with existing importers.
 */
import type {
    AccommodationCardData,
    AccommodationDetailData,
    ArticleCardData,
    CardAmenityFeature,
    DestinationCardData,
    DetailAmenity,
    DetailFaq,
    DetailFeature,
    EventCardData,
    EventDetailData,
    ExperienceCardData,
    ExperienceContactInfo,
    ExperienceDetailData,
    ExperienceSocialNetworks,
    PartnerData,
    PartnerDetailData,
    ReviewCardData,
    VenueCardData,
    VenueContactInfo,
    VenueDailySpecial,
    VenueDetailData,
    VenueDetailLocation,
    VenueEvent,
    VenueMenuSection,
    VenueOpeningHoursEntry,
    VenueSocialNetworks,
    VenueWhatsappState
} from '@/data/types';
import { getInitialsFromName } from '../avatar-utils';
import type { SupportedLocale } from '../i18n';
import { parseListingPolicyValues } from '../listing/listing-policies';
import { normalizeListingVideos } from '../listing/listing-videos';
import { parseLocationException } from '../listing/location-exception-view';
import { webLogger } from '../logger';
import {
    extractFeaturedImage,
    extractGalleryItems,
    extractGalleryUrls,
    type MediaAttribution,
    toRenderableImageUrl
} from '../media';
import { resolvePromotionBadges } from '../promotions/promotion-badges';
import {
    type I18nTextLike,
    resolveI18nText,
    resolveI18nTextWithLegacyFallback
} from '../resolve-i18n-text';
import { resolveSafeExternalUrl } from '../safe-external-url';
import { resolveSeoOverride, SEO_SOURCE_LOCALE } from '../seo';
import { buildUnitCardView } from '../units/unit-card-view';
import { toVenueNightInfo } from '../venue/night-info';
import {
    parsePublicDimensionRatings,
    parseReviewDimensionIds
} from '../venue/review-dimensions-view';
import { parseBirthdayBenefit } from '../venue-reservations/birthday-benefit';
import { readHostedVideo } from './hosted-video';

// Re-export types from canonical source for backward compatibility
export type {
    AccommodationCardData,
    AccommodationDetailData,
    ArticleCardData,
    CardAmenityFeature,
    CardLocation,
    CardPrice,
    DestinationCardData,
    EventCardData,
    EventDetailData,
    EventLocation,
    ExperienceCardData,
    ExperienceDetailData,
    ReviewCardData,
    VenueCardData,
    VenueDetailData
} from '@/data/types';

/**
 * Normalizes a raw destination `faqs` array (from the public detail API) into
 * the clean `DetailFaq[]` shape consumed by `DestinationFaqAccordion` and the
 * `FAQPageJsonLd` builder. Tolerates a missing/non-array input (returns []).
 *
 * HOS-117: resolves the localized `questionI18n`/`answerI18n` fields for the
 * active `locale`, falling back to the legacy Spanish `question`/`answer` text
 * when a translation is absent. `resolvedLocale` records the language the text
 * actually resolved to so the caller can emit an honest `inLanguage`.
 *
 * @param raw - The `faqs` field from a destination detail API response.
 * @param locale - Active page locale used to resolve i18n text (defaults to `es`).
 * @returns Array of normalized FAQ items (empty when absent).
 */
export function toDestinationFaqs(raw: unknown, locale = 'es'): DetailFaq[] {
    return mapDetailFaqs(raw, locale);
}

/**
 * Resolves one FAQ text field for `locale` under the FAQ contract: use the
 * requested locale's translation only when present, otherwise the legacy
 * plain-text column, which is the authoritative Spanish (es) source. Unlike the
 * generic resolveI18nText, this never cross-falls to another locale — so an
 * i18n object missing the requested key never surfaces en/pt text over the
 * legacy es content (HOS-117 / judgment-day C2).
 */
function resolveFaqField(
    i18n: unknown,
    legacy: unknown,
    locale: string
): { readonly text: string; readonly locale: 'es' | 'en' | 'pt' } {
    if (i18n && typeof i18n === 'object') {
        const localized = (i18n as I18nTextLike)[locale as keyof I18nTextLike];
        if (localized) return { text: localized, locale: locale as 'es' | 'en' | 'pt' };
    }
    // No translation for the requested locale — the legacy column is the es source.
    return { text: String(legacy ?? ''), locale: 'es' };
}

/**
 * Shared FAQ normalizer for every entity detail transform (accommodation,
 * destination, experience, venue) — HOS-117. Resolves the localized
 * `questionI18n`/`answerI18n` fields for `locale`, falling back to the legacy
 * Spanish `question`/`answer` text when a translation is absent, and records
 * the language the text actually resolved to in `resolvedLocale`.
 *
 * @param raw - The raw `faqs` array from a public detail API response.
 * @param locale - Active page locale used to resolve i18n text.
 * @returns Array of normalized FAQ items (empty when the input is not an array).
 */
function mapDetailFaqs(raw: unknown, locale: string): DetailFaq[] {
    if (!Array.isArray(raw)) return [];
    return (raw as ReadonlyArray<Record<string, unknown>>).map((faq) => {
        const q = resolveFaqField(faq.questionI18n, faq.question, locale);
        const a = resolveFaqField(faq.answerI18n, faq.answer, locale);
        return {
            id: String(faq.id || ''),
            question: q.text,
            answer: a.text,
            category: faq.category ? String(faq.category) : null,
            // Honest per-FAQ language: both fields must agree, else the pair is
            // mixed and we report the platform default (es).
            resolvedLocale: q.locale === a.locale ? q.locale : 'es'
        };
    });
}

/**
 * Determines the honest BCP-47 `inLanguage` for a FAQPage JSON-LD block built
 * from a resolved `DetailFaq[]` (HOS-117). Returns the requested `locale` only
 * when the set is non-empty and every FAQ's text actually resolved to it;
 * otherwise `'es'` — the language the legacy fallback text is in. This prevents
 * declaring `inLanguage="en"` over Spanish content when no translation exists.
 *
 * @param faqs - Resolved FAQs carrying `resolvedLocale`.
 * @param locale - The requested page locale.
 * @returns The language code to place on the FAQPage node.
 */
/**
 * Drops the FAQs that did not resolve into the page's language — HOS-616.
 *
 * A destination FAQ with no localized text for the active locale falls back to
 * the legacy Spanish columns, so under /en and /pt the block rendered Spanish
 * while the surrounding page was translated. That is worse than rendering
 * nothing: it tells a crawler the English page is written in English and then
 * serves it Spanish prose.
 *
 * HOS-3081 made this the ONE FAQ criterion of every detail page (accommodation,
 * venue and experience used to render the Spanish fallback under /en and /pt).
 * A FAQ without `resolvedLocale` was not routed through i18n (the standalone
 * FAQ endpoints return the plain Spanish columns), so it counts as `es`.
 *
 * Under /es every FAQ resolves to Spanish, so nothing is ever hidden there. A
 * FAQ whose question and answer disagree is reported as Spanish by
 * {@link mapDetailFaqs} and is therefore dropped too — a half-translated pair
 * is not a translated pair.
 *
 * @param faqs - Normalized FAQs from a public detail transform.
 * @param locale - Active page locale.
 * @returns Only the FAQs whose text really is in that locale.
 */
export function faqsInPageLanguage<T extends Pick<DetailFaq, 'resolvedLocale'>>(
    faqs: ReadonlyArray<T>,
    locale: string
): T[] {
    return faqs.filter((faq) => (faq.resolvedLocale ?? 'es') === locale);
}

export function faqSetInLanguage(
    faqs: ReadonlyArray<Pick<DetailFaq, 'resolvedLocale'>>,
    locale: string
): string {
    return faqs.length > 0 && faqs.every((faq) => (faq.resolvedLocale ?? 'es') === locale)
        ? locale
        : 'es';
}

// --- Accommodation Card Data (Detailed) --- unique to transforms

/** Props for AccommodationCardDetailed component. */
export interface AccommodationDetailedCardData {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly type: string;
    readonly images: readonly string[];
    readonly location: { readonly city?: string; readonly state?: string };
    readonly capacity?: number;
    readonly bedrooms?: number;
    readonly beds?: number;
    readonly bathrooms?: number;
    readonly averageRating: number;
    readonly reviewsCount: number;
    readonly price?: { readonly amount: number; readonly currency: string };
    readonly isFeatured: boolean;
}

// --- Helper: derive city fields from cityDestination (SPEC-095) ---

/**
 * Derives flat city fields from an API entity's `cityDestination` projection.
 * Falls back to the legacy `destination`/`location.city` shape when the API
 * response predates SPEC-095 so older fixtures keep rendering during the
 * migration window. After re-seeding, the legacy branches should be unreachable
 * — a `webLogger.warn` records the fallback so we can spot lingering payloads.
 *
 * @param item - Raw API entity carrying either `cityDestination`, `destination`,
 * or `location.city`.
 * @returns `{ cityName, cityPath, cityDestinationSlug }` — empty strings when
 * none of the sources are present.
 */
function deriveCityFields(source: Record<string, unknown> | undefined): {
    readonly cityName: string;
    readonly cityPath: string;
    readonly cityDestinationSlug: string;
} {
    if (!source) return { cityName: '', cityPath: '', cityDestinationSlug: '' };

    const cityDestination = source.cityDestination as
        | { name?: unknown; path?: unknown; slug?: unknown }
        | undefined;

    if (cityDestination?.name) {
        return {
            cityName: String(cityDestination.name ?? ''),
            cityPath: String(cityDestination.path ?? ''),
            cityDestinationSlug: String(cityDestination.slug ?? '')
        };
    }

    const legacyDestination = source.destination as
        | { name?: unknown; path?: unknown; slug?: unknown }
        | undefined;
    const legacyLocation = source.location as { city?: unknown } | undefined;
    const legacyInlineCity = (source as { city?: unknown }).city;
    const legacyCityName = String(
        legacyDestination?.name || legacyLocation?.city || legacyInlineCity || ''
    );

    if (legacyCityName) {
        webLogger.warn(
            'transforms.deriveCityFields: cityDestination missing, using legacy fallback',
            {
                entityId: String((source as { id?: unknown }).id ?? ''),
                entitySlug: String((source as { slug?: unknown }).slug ?? '')
            }
        );
        return {
            cityName: legacyCityName,
            cityPath: String(legacyDestination?.path ?? ''),
            cityDestinationSlug: String(legacyDestination?.slug ?? '')
        };
    }

    return { cityName: '', cityPath: '', cityDestinationSlug: '' };
}

// --- Helper: extract relation items (amenities / features) ---

/**
 * Extracts amenity or feature items from a relation join array.
 */
function extractRelationItems(
    items: unknown,
    relationKey: 'amenity' | 'feature'
): readonly CardAmenityFeature[] | undefined {
    if (!Array.isArray(items)) return undefined;

    const mapped = (items as Array<Record<string, unknown>>)
        .map((rel) => {
            const nested = rel[relationKey] as Record<string, unknown> | undefined;
            return {
                key: String(nested?.slug || nested?.name || ''),
                label: String(nested?.description || nested?.name || rel.name || ''),
                icon: String(nested?.icon || ''),
                displayWeight: Number(nested?.displayWeight ?? 50)
            };
        })
        .filter((item) => item.key)
        // SPEC-018: surface higher-weight items first so cards/grids that slice
        // (e.g. AccommodationCard top-4 amenities) show the most important ones.
        .sort((a, b) => b.displayWeight - a.displayWeight);

    return mapped.length > 0 ? mapped : undefined;
}

// --- Transform functions ---

/**
 * Transforms a raw API accommodation item to AccommodationCard props.
 *
 * @param item - Raw accommodation object from the API
 * @returns Typed AccommodationCardData for the card component
 */
/** HOS-2589 D-6: the list's promotion presence flags, only when present. */
function promotionBadgeFlags(item: Record<string, unknown>): {
    readonly hasFreePromotion?: boolean;
    readonly hasVipPromotion?: boolean;
} {
    const { free, vip } = resolvePromotionBadges(item);
    return {
        ...(free ? { hasFreePromotion: true } : {}),
        ...(vip ? { hasVipPromotion: true } : {})
    };
}

export function toAccommodationCardProps({
    item,
    locale = 'es',
    searchedGuests
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
    /** People the visitor searched for, so a complex can say that its units add up to them. */
    readonly searchedGuests?: number;
}): AccommodationCardData {
    const priceData = item.price as
        | { price?: number; amount?: number; currency?: string }
        | undefined;

    const locationObj = item.location as Record<string, unknown> | undefined;
    const { cityName, cityPath, cityDestinationSlug } = deriveCityFields(item);
    const city = cityName;
    const state = String(locationObj?.state || '');

    const { featuredImage, galleryUrls } = processEntityImages({
        item,
        entity: 'accommodation',
        id: String(item.id || ''),
        extract: true,
        fallback: '/assets/images/placeholder-accommodation.svg'
    });

    // photoCount: prefer gallery length; fall back to 1 if only the featured
    // image is present (no gallery), or 0 when there is no real media so the
    // card hides the badge instead of misleading the user.
    const hasRealFeatured =
        featuredImage.url.length > 0 && !featuredImage.url.includes('placeholder');
    const photoCount = galleryUrls.length > 0 ? galleryUrls.length : hasRealFeatured ? 1 : 0;

    const type = String(item.type || item.accommodationType || '');
    const price =
        priceData?.price != null || priceData?.amount != null
            ? {
                  amount: Number(priceData?.amount ?? priceData?.price ?? 0),
                  currency: priceData?.currency ?? 'ARS',
                  period: 'noche'
              }
            : undefined;
    const units = buildUnitCardView({
        item,
        type,
        price,
        locale: locale as SupportedLocale,
        searchedGuests
    });

    return {
        id: String(item.id || ''),
        slug: String(item.slug || ''),
        name: resolveI18nTextWithLegacyFallback({
            i18n: item.nameI18n as I18nTextLike | string | undefined,
            legacy: item.name,
            locale
        }),
        summary: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary ?? item.description,
            locale
        }),
        type,
        featuredImage,
        photoCount,
        averageRating: Number(item.averageRating || 0),
        reviewsCount: Number(item.reviewsCount || item.ratingCount || 0),
        location: { city, state },
        isFeatured: Boolean(item.isFeatured),
        // SPEC-291: manual verification flag. Owner entitlement gating
        // (HAS_VERIFICATION_BADGE) is already applied server-side.
        isVerified: Boolean(item.isVerified),
        createdAt: item.createdAt ? String(item.createdAt) : undefined,
        price,
        amenities: extractRelationItems(item.amenities, 'amenity'),
        features: extractRelationItems(item.features, 'feature'),
        cityName,
        cityPath,
        cityDestinationSlug,
        approximateLocation: (() => {
            const aprox = item.approximateLocation as
                | { lat?: number; lng?: number; radiusMeters?: number }
                | undefined;
            if (!aprox || aprox.lat == null || aprox.lng == null || !aprox.radiusMeters) {
                return undefined;
            }
            return {
                lat: Number(aprox.lat),
                lng: Number(aprox.lng),
                radiusMeters: Number(aprox.radiusMeters)
            };
        })(),
        // SPEC-098: pass through favorite/bookmark enrichment when present.
        // These fields are populated by the listing page after a bulk-check API
        // call. They are intentionally absent on unenriched responses so
        // FavoriteButton can fall back to its own single-check on mount.
        isFavorited: item.isFavorited === undefined ? undefined : Boolean(item.isFavorited),
        favoriteBookmarkId: (() => {
            if (item.favoriteBookmarkId === undefined) return undefined;
            return item.favoriteBookmarkId === null ? null : String(item.favoriteBookmarkId);
        })(),
        bookmarkCount: item.bookmarkCount === undefined ? undefined : Number(item.bookmarkCount),
        // F1: owner-level AI_CHAT entitlement, surfaced by the public list
        // endpoint. Absent on responses that don't enrich it.
        hasAiChat: item.hasAiChat === undefined ? undefined : Boolean(item.hasAiChat),
        ...promotionBadgeFlags(item),
        ...(units === undefined ? {} : { units })
    };
}

/**
 * Transforms a raw API accommodation item to AccommodationCardDetailed props.
 * Includes gallery images, capacity, and room specs from extraInfo.
 *
 * @param item - Raw accommodation object from the API
 * @returns Typed AccommodationDetailedCardData for the detailed card component
 */
export function toAccommodationDetailedProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): AccommodationDetailedCardData {
    const { featuredImage, galleryUrls } = processEntityImages({
        item,
        entity: 'accommodation-detailed',
        id: String(item.id || ''),
        extract: true,
        fallback: '/assets/images/placeholder-accommodation.svg'
    });
    const images = galleryUrls.length > 0 ? galleryUrls : [featuredImage.url];

    const locationObj = item.location as Record<string, unknown> | undefined;
    const extraInfo = item.extraInfo as Record<string, unknown> | undefined;
    const priceData = item.price as
        | { amount?: number; price?: number; currency?: string }
        | undefined;

    const { cityName } = deriveCityFields(item);

    return {
        id: String(item.id || ''),
        slug: String(item.slug || ''),
        name: resolveI18nTextWithLegacyFallback({
            i18n: item.nameI18n as I18nTextLike | string | undefined,
            legacy: item.name,
            locale
        }),
        type: String(item.type || item.accommodationType || ''),
        images,
        location: {
            city: cityName || undefined,
            state: locationObj?.state ? String(locationObj.state) : undefined
        },
        capacity: extraInfo?.capacity ? Number(extraInfo.capacity) : undefined,
        bedrooms: extraInfo?.bedrooms ? Number(extraInfo.bedrooms) : undefined,
        beds: extraInfo?.beds ? Number(extraInfo.beds) : undefined,
        bathrooms: extraInfo?.bathrooms ? Number(extraInfo.bathrooms) : undefined,
        averageRating: Number(item.averageRating ?? 0),
        reviewsCount: Number(item.reviewsCount ?? 0),
        price:
            priceData?.amount != null || priceData?.price != null
                ? {
                      amount: Number(priceData?.amount ?? priceData?.price ?? 0),
                      currency: priceData?.currency ?? 'ARS'
                  }
                : undefined,
        isFeatured: Boolean(item.isFeatured)
    };
}

/**
 * Transforms a raw API destination item to DestinationCard props.
 *
 * @param item - Raw destination object from the API
 * @returns Typed DestinationCardData for the card component
 */
export function toDestinationCardProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): DestinationCardData {
    const { featuredImage } = processEntityImages({
        item,
        entity: 'destination',
        id: String(item.slug || ''),
        extract: true,
        fallback: '/assets/images/placeholder-destination.svg'
    });

    // `gallery` on DestinationCardData carries `{ url, caption }` objects,
    // not plain URL strings — keep the inline construction here (option 2b).
    const mediaObj = item.media as
        | { gallery?: Array<{ url?: string; caption?: string }> }
        | undefined;
    const locationObj = item.location as
        | { coordinates?: { lat?: string; long?: string } }
        | undefined;
    const coords = locationObj?.coordinates;
    const attractions = item.attractions as
        | Array<{ id: string; name: string; icon?: string; displayWeight?: number }>
        | undefined;

    const id = String(item.id || '');
    if (!id) {
        webLogger.warn(
            'transforms.toDestinationCardProps: destination has no UUID id — FavoriteButton entityId will be empty',
            { slug: String(item.slug || '') }
        );
    }

    return {
        id,
        slug: String(item.slug || ''),
        name:
            resolveI18nTextWithLegacyFallback({
                i18n: item.nameI18n as I18nTextLike | string | undefined,
                legacy: item.name,
                locale
            }) || 'Sin nombre',
        summary: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary ?? item.description,
            locale
        }),
        featuredImage,
        accommodationsCount: Number(item.accommodationsCount || 0),
        isFeatured: Boolean(item.isFeatured),
        path: String(item.path || item.slug || ''),
        averageRating: Number(item.averageRating ?? 0),
        reviewsCount: Number(item.reviewsCount ?? 0),
        eventsCount: Number(item.eventsCount ?? 0),
        attractions:
            attractions
                ?.map((a) => ({
                    id: a.id,
                    name: a.name,
                    icon: a.icon,
                    displayWeight: a.displayWeight ?? 50
                }))
                // SPEC-018: order attractions by displayWeight DESC so consumers
                // that slice the array surface the most relevant ones first.
                .sort((a, b) => b.displayWeight - a.displayWeight) ?? [],
        gallery: mediaObj?.gallery?.map((g) => ({ url: g.url ?? '', caption: g.caption })) ?? [],
        coordinates:
            coords?.lat && coords?.long ? { lat: coords.lat, long: coords.long } : undefined,
        ratingDimensions: (item.rating as Record<string, number>) ?? undefined
    };
}

/**
 * Result item type for `toDestinationPointOfInterestListProps` (HOS-146).
 * Single canonical shape consumed by BOTH the POI grid
 * (`DestinationPOISection.astro`, PRIMARY-only) and the POI map
 * (`DestinationPOIMap.client.tsx`, all POIs with coordinates) — one
 * transform per entity, per `apps/web/CLAUDE.md`.
 */
export interface DestinationPointOfInterestItem {
    readonly id: string;
    readonly slug: string;
    readonly type: string;
    /** `null` when the POI has no coordinates (HOS-138 — coords are nullable). */
    readonly lat: number | null;
    /** `null` when the POI has no coordinates (HOS-138 — coords are nullable). */
    readonly long: number | null;
    /** PRIMARY (city-core) vs NEARBY (far-out) — HOS-146. */
    readonly relation: 'PRIMARY' | 'NEARBY';
    readonly description?: string | null;
    readonly descriptionI18n?: I18nTextLike | null;
    readonly nameI18n?: I18nTextLike | null;
    readonly isFeatured?: boolean;
    readonly displayWeight?: number;
    /**
     * Whether this POI has a detail page at `/destinos/lugar/{slug}/`. Only a
     * curated handful of the 842-row catalog do; the route 404s the rest. The
     * card links its name only when this is `true`, so the grid can never
     * advertise a URL that does not resolve.
     */
    readonly hasOwnPage?: boolean;
    /**
     * The POI's primary category (HOS-182) — `{ slug, nameI18n }`, or `null`
     * when the POI has no primary category assigned. Absent/null is an
     * EXPECTED state (data is known-dirty, see HOS-177), never an error.
     * Consumers resolve icon + marker color from `primaryCategory.slug` via
     * `@repo/icons`' `getPoiCategoryIcon`/`getPoiCategoryColorScheme`, falling
     * back to the legacy `type`-based mapping when it is `null`.
     */
    readonly primaryCategory?: {
        readonly slug: string;
        readonly nameI18n?: I18nTextLike | null;
    } | null;
    /**
     * The POI's FULL set of category slugs (HOS-147) — every `r_poi_category`
     * row, not just the primary one. Backs the client-side thematic filter's
     * membership test (`matchesActivePoiCategories`), which must match against
     * ALL of a POI's categories. Always an array (empty when the POI has no
     * categories); never `undefined` after transform.
     */
    readonly categories: ReadonlyArray<{ readonly slug: string }>;
}

/**
 * Converts the raw `dest.pointsOfInterest` API payload (HOS-138 nullable
 * coords, HOS-146 PRIMARY/NEARBY `relation`, HOS-182 `primaryCategory`) into
 * the single shape both `DestinationPOISection.astro` (grid, PRIMARY-only)
 * and `DestinationPOIMap` (map, all POIs with coordinates) consume. Never
 * passes raw API data to components (project rule) — missing/malformed
 * fields degrade to safe defaults instead of throwing.
 *
 * @param pointsOfInterest - Raw `dest.pointsOfInterest` array from the public destination endpoint
 * @returns The normalized POI list, one entry per input item
 */
export function toDestinationPointOfInterestListProps({
    pointsOfInterest
}: {
    readonly pointsOfInterest: ReadonlyArray<Record<string, unknown>>;
}): ReadonlyArray<DestinationPointOfInterestItem> {
    return pointsOfInterest.map((poi) => {
        const lat = typeof poi.lat === 'number' && Number.isFinite(poi.lat) ? poi.lat : null;
        const long = typeof poi.long === 'number' && Number.isFinite(poi.long) ? poi.long : null;
        const rawCategory = poi.primaryCategory as
            | { slug?: unknown; nameI18n?: unknown }
            | null
            | undefined;
        const primaryCategory =
            rawCategory && typeof rawCategory.slug === 'string'
                ? {
                      slug: rawCategory.slug,
                      nameI18n: (rawCategory.nameI18n as I18nTextLike | null | undefined) ?? null
                  }
                : null;
        // HOS-147: the POI's full category set. Defensively normalize — keep
        // only well-formed `{ slug: string }` entries, default to [].
        const rawCategories = Array.isArray(poi.categories) ? poi.categories : [];
        const categories = rawCategories
            .map((c) => (c as { slug?: unknown })?.slug)
            .filter((slug): slug is string => typeof slug === 'string' && slug.length > 0)
            .map((slug) => ({ slug }));
        return {
            id: String(poi.id ?? ''),
            slug: String(poi.slug ?? ''),
            type: String(poi.type ?? ''),
            lat,
            long,
            relation: poi.relation === 'NEARBY' ? 'NEARBY' : 'PRIMARY',
            description: (poi.description as string | null | undefined) ?? null,
            descriptionI18n: (poi.descriptionI18n as I18nTextLike | null | undefined) ?? null,
            nameI18n: (poi.nameI18n as I18nTextLike | null | undefined) ?? null,
            isFeatured: Boolean(poi.isFeatured),
            // Strict `=== true`: a payload that omits the key must be treated
            // as "no page", matching the route's own gate. `Boolean()` would
            // agree here, but the explicit comparison keeps the three
            // enforcement points (route, sitemap, card) reading identically.
            hasOwnPage: poi.hasOwnPage === true,
            displayWeight: typeof poi.displayWeight === 'number' ? poi.displayWeight : 0,
            primaryCategory,
            categories
        };
    });
}

/**
 * Transforms a raw API event item to EventCard props.
 *
 * @param item - Raw event object from the API
 * @returns Typed EventCardData for the card component
 */
export function toEventCardProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): EventCardData {
    const { featuredImage } = processEntityImages({
        item,
        entity: 'event',
        id: String(item.slug || ''),
        extract: true,
        fallback: '/assets/images/placeholder-event.svg'
    });

    const dateObj = item.date as
        | { start?: string; end?: string; precision?: string; isAllDay?: boolean }
        | undefined;
    const locationObj = item.location as Record<string, unknown> | undefined;
    const organizerObj = item.organizer as Record<string, unknown> | undefined;
    const { cityName, cityPath, cityDestinationSlug } = deriveCityFields(locationObj);

    const id = String(item.id || '');
    if (!id) {
        webLogger.warn(
            'transforms.toEventCardProps: event has no UUID id — FavoriteButton entityId will be empty',
            { slug: String(item.slug || '') }
        );
    }

    const organizerName = organizerObj?.name ? String(organizerObj.name) : '';
    const organizerSlug = organizerObj?.slug ? String(organizerObj.slug) : undefined;

    return {
        id,
        slug: String(item.slug || ''),
        name: resolveI18nTextWithLegacyFallback({
            i18n: item.nameI18n as I18nTextLike | string | undefined,
            legacy: item.name,
            locale
        }),
        summary: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary ?? item.description,
            locale
        }),
        featuredImage,
        category: String(item.category || ''),
        date: {
            start: String(dateObj?.start || item.startDate || ''),
            end: dateObj?.end
                ? String(dateObj.end)
                : item.endDate
                  ? String(item.endDate)
                  : undefined,
            // HOS-280: precision is nested at item.date.precision.
            precision: dateObj?.precision === 'MONTH' ? 'MONTH' : 'EXACT',
            ...(dateObj?.isAllDay === true || (dateObj?.isAllDay == null && item.isAllDay === true)
                ? { isAllDay: true }
                : {})
        },
        isFeatured: Boolean(item.isFeatured),
        location: locationObj
            ? {
                  name: String(locationObj.placeName || locationObj.name || ''),
                  city: cityName
              }
            : undefined,
        organizer: organizerName ? { name: organizerName, slug: organizerSlug } : undefined,
        cityName,
        cityPath,
        cityDestinationSlug,
        isFavorited: item.isFavorited === undefined ? undefined : Boolean(item.isFavorited),
        favoriteBookmarkId:
            item.favoriteBookmarkId === undefined
                ? undefined
                : item.favoriteBookmarkId === null
                  ? null
                  : String(item.favoriteBookmarkId),
        bookmarkCount: item.bookmarkCount === undefined ? undefined : Number(item.bookmarkCount)
    };
}

/**
 * Transforms a raw API post item to ArticleCard props.
 *
 * @param item - Raw post object from the API
 * @returns Typed ArticleCardData for the card component
 */
export function toArticleCardProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): ArticleCardData {
    const id = String(item.id || '');
    if (!id) {
        webLogger.warn(
            'transforms.toArticleCardProps: post has no UUID id — FavoriteButton entityId will be empty',
            { slug: String(item.slug || '') }
        );
    }

    const authorObj = item.author as Record<string, unknown> | undefined;
    // `displayName` is the ONLY name this payload carries: every public post
    // route strips its response through `PostPublicSchema`, whose `author` is
    // the narrow `PostAuthorPublicSchema` (id, displayName, slug, image).
    // `firstName`/`lastName` are deliberately NOT exposed — this used to fall
    // back to `firstName + lastName`, which published an author's legal name on
    // every article card, including the HOS-375 author page's own posts block,
    // for anyone whose `display_name` was empty. That is a real production
    // state: Better Auth writes the column directly, bypassing the Zod write
    // schemas, so `''` and `null` both exist. Same resolution as the event
    // byline in `toEventDetailProps` below.
    const resolvedAuthorName = String(item.authorName || authorObj?.displayName || '').trim();
    // Fallback when the public posts endpoint does not JOIN the author table,
    // or when the author never chose a display name. Keeps the UI complete and
    // signals editorial ownership rather than leaving the byline empty — and,
    // unlike a legal-name fallback, publishes nothing about the person.
    const authorName = resolvedAuthorName || 'Equipo Hospeda';
    // `PostAuthorPublicSchema.image` asserts type but NOT URL format on purpose
    // (HOS-375): `users.image` is written outside Zod by Better Auth, and a
    // strict response schema would fail-close the whole listing to a 500. The
    // schema therefore hands the raw stored value through, and dropping a value
    // the browser cannot load is this transform's job — otherwise a junk string
    // reaches `<img src>` and renders a broken-image icon on every card.
    const authorAvatar =
        toRenderableImageUrl(item.authorAvatar) ?? toRenderableImageUrl(authorObj?.image);

    const { featuredImage } = processEntityImages({
        item,
        entity: 'post',
        id: String(item.slug || ''),
        extract: true,
        fallback: '/assets/images/placeholder-blog.svg'
    });

    return {
        id,
        slug: String(item.slug || ''),
        title: resolveI18nTextWithLegacyFallback({
            i18n: item.titleI18n as I18nTextLike | string | undefined,
            legacy: item.title,
            locale
        }),
        summary: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary ?? item.content,
            locale
        }),
        featuredImage,
        category: String(item.category || ''),
        publishedAt: String(item.publishedAt || item.createdAt || ''),
        readingTimeMinutes: Number(item.readingTimeMinutes || 0),
        authorName,
        authorAvatar,
        isFeatured: Boolean(item.isFeatured),
        isNews: item.isNews ? Boolean(item.isNews) : false,
        expiresAt: item.expiresAt ? String(item.expiresAt) : undefined,
        tags: Array.isArray(item.tags) ? item.tags.map(String) : undefined,
        isFavorited: item.isFavorited === undefined ? undefined : Boolean(item.isFavorited),
        favoriteBookmarkId:
            item.favoriteBookmarkId === undefined
                ? undefined
                : item.favoriteBookmarkId === null
                  ? null
                  : String(item.favoriteBookmarkId),
        bookmarkCount: item.bookmarkCount === undefined ? undefined : Number(item.bookmarkCount)
    };
}

/**
 * Transforms a raw API testimonial item to ReviewCard props.
 *
 * @param item - Raw testimonial object from the testimonials API
 * @returns Typed ReviewCardData for the carousel component
 */
export function toTestimonialCardProps({
    item
}: {
    readonly item: Record<string, unknown>;
}): ReviewCardData {
    return {
        id: String(item.id || ''),
        quote: String(item.comment || item.title || ''),
        rating: Number(item.rating ?? 0),
        reviewerName: String(item.userName || 'Usuario'),
        reviewerOrigin: String(item.entityName || ''),
        // Routed through `toRenderableImageUrl` rather than a bare `String()`
        // for two reasons. It is the same screening the sibling author-avatar
        // field already gets (HOS-375): `avatarUrl` is written outside Zod, so
        // a bare relative path or a `javascript:` value can reach here and
        // render a broken image. And it is what puts the field inside the
        // HOS-1144 CI cost guard — TestimonialsSection hands this value
        // straight to Astro's `getImage()`, whose server-side fetch is exactly
        // what must not reach Cloudinary during a CI run.
        reviewerAvatar: toRenderableImageUrl(item.avatarUrl),
        initials: getInitialsFromName(String(item.userName || 'U')),
        location: String(item.entityName || ''),
        entityName: String(item.entityName || ''),
        entityType:
            item.type === 'accommodation' || item.type === 'destination' ? item.type : undefined,
        entitySlug: item.entitySlug ? String(item.entitySlug) : undefined,
        badge:
            item.type === 'accommodation'
                ? 'Alojamiento'
                : item.type === 'destination'
                  ? 'Destino'
                  : undefined,
        date: item.date ? String(item.date) : undefined
    };
}

// --- Accommodation Detail Page ---

/**
 * Transforms a raw API accommodation response (from getBySlug) into
 * AccommodationDetailData for the detail page.
 *
 * IMPORTANT: Uses `price.price` (canonical PriceSchema field).
 * Does NOT propagate the legacy `price.amount` fallback.
 *
 * SPEC-172 PR2: amenity and feature catalog `name` (and `description`) changed
 * from plain strings to JSONB i18n objects `{ es, en, pt }`. The `locale`
 * parameter is used to resolve these objects to plain strings before the data
 * reaches components. Defaults to `'es'` if omitted.
 *
 * @param item - Raw accommodation object from the API (getBySlug response)
 * @param locale - Page locale used to resolve i18n name/description fields
 * @returns Typed AccommodationDetailData for the detail page components
 */
export function toAccommodationDetailPageProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): AccommodationDetailData {
    const mediaObj = item.media as { images?: string[]; videos?: string[] } | undefined;
    // HOS-554: no `locationObj` here. The public payload's `location` is `{}`
    // (SPEC-097 strips `coordinates` for every non-owner) and nothing in this
    // transform reads it any more — see the `approximateLocation` note below.
    // SPEC-095: prefer the `cityDestination` projection from the API; fall back
    // to the legacy heavy `destination` relation while older payloads still circulate.
    const cityDestinationObj = item.cityDestination as Record<string, unknown> | undefined;
    const destinationObj =
        cityDestinationObj ?? (item.destination as Record<string, unknown> | undefined);
    const priceObj = item.price as Record<string, unknown> | null | undefined;
    const extraInfoObj = item.extraInfo as Record<string, unknown> | null | undefined;
    const seoObj = item.seo as Record<string, unknown> | null | undefined;
    const ownerObj = item.owner as Record<string, unknown> | null | undefined;
    const amenitiesArr = item.amenities as readonly Record<string, unknown>[] | undefined;
    const featuresArr = item.features as readonly Record<string, unknown>[] | undefined;
    const faqsArr = item.faqs as readonly Record<string, unknown>[] | undefined;
    // --- Contact info + social networks (H-118) ---
    // `contactInfo` on the wire carries only `mobilePhone`/`personalEmail`/
    // `website` (AccommodationPublicSchema's narrowed public projection —
    // `whatsapp` deliberately stays off it, see the WHATSAPP note on
    // `hasWhatsapp` above). `socialNetworks` carries more platforms than the
    // owner approved for this page; only facebook/instagram are read here.
    //
    // `website`/`facebook`/`instagram` are host-authored strings that reach
    // an `href` unreviewed: `z.string().url()` on the write side does NOT
    // restrict the scheme (`javascript:`/`data:`/`vbscript:` all parse as
    // valid URLs), so this is a stored-XSS sink unless filtered here to an
    // http/https allow-list. `resolveSafeExternalUrl` does that; `phone`/
    // `email` don't need it — they're appended after a hardcoded `tel:`/
    // `mailto:` prefix, so the value can never take over the scheme.
    const contactInfoRaw = item.contactInfo as Record<string, unknown> | undefined;
    const socialNetworksRaw = item.socialNetworks as Record<string, unknown> | undefined;
    const safeWebsite = resolveSafeExternalUrl(
        contactInfoRaw?.website == null ? undefined : String(contactInfoRaw.website)
    );
    const safeFacebook = resolveSafeExternalUrl(
        socialNetworksRaw?.facebook == null ? undefined : String(socialNetworksRaw.facebook)
    );
    const safeInstagram = resolveSafeExternalUrl(
        socialNetworksRaw?.instagram == null ? undefined : String(socialNetworksRaw.instagram)
    );
    const phone = contactInfoRaw?.mobilePhone ? String(contactInfoRaw.mobilePhone) : undefined;
    // HOS-2042: the optional landline, published next to the mobile phone.
    const landlinePhone = contactInfoRaw?.workPhone ? String(contactInfoRaw.workPhone) : undefined;
    const email = contactInfoRaw?.personalEmail ? String(contactInfoRaw.personalEmail) : undefined;
    const contactInfo: AccommodationDetailData['contactInfo'] =
        phone || landlinePhone || email || safeWebsite
            ? { phone, landlinePhone, email, website: safeWebsite }
            : undefined;
    const socialNetworks: AccommodationDetailData['socialNetworks'] =
        safeFacebook || safeInstagram
            ? { facebook: safeFacebook, instagram: safeInstagram }
            : undefined;
    // H-125: the rich shape carries the cover photo's author-written alt text.
    // The URL-only wrapper drops it, which is why every cover fell back to the
    // listing name.
    // HOS-881: this URL feeds the JSON-LD `image` field directly
    // (`LodgingBusinessJsonLd` on the detail page) AND, indirectly, the
    // `og:image` meta tag. The indirect path matters for tracing this: the
    // detail page passes it as `ogImage` to `SEOHead.astro`, which folds it
    // into a `/api/og/?...&image=<this-url>&...` endpoint URL (NOT a
    // `<meta>` pointing straight at Cloudinary — see `buildOgImagePath` in
    // `apps/web/src/lib/og-template.ts`), and that endpoint's Satori template
    // renders the photo full-bleed at a hard 1200x630 with `object-fit:
    // cover` (`og-template.ts` around the `img(image, {width:1200,
    // height:630, objectFit:'cover'})` node). A 400x300 (`card`) source fed
    // into that meant a 3x upscale on every share preview — hence `og`, not
    // `card`.
    //
    // Three OTHER call sites read this same field and strip the transform
    // baked in here before re-applying their own preset, so raising it does
    // not regress their byte size: `ImageGallery.client.tsx`'s featured
    // cell, `CompareBar.client.tsx`'s thumbnail (both via
    // `stripCloudinaryTransform` + `getMediaUrl`), and
    // `alojamientos/[slug]/fotos.astro`'s featured cell + video-poster
    // fallback (HOS-881 M-1 — this one did NOT strip until this same
    // change; a stale claim of "the other consumers are safe" is exactly
    // what let it go unnoticed, so if a future edit adds a fourth
    // consumer, verify it strips too instead of trusting this comment).
    const featuredImage = extractFeaturedImage(item, {
        fallback: '/assets/images/placeholder-accommodation.svg',
        preset: 'og'
    });

    return {
        id: String(item.id || ''),
        slug: String(item.slug || ''),
        name: resolveI18nTextWithLegacyFallback({
            i18n: item.nameI18n as I18nTextLike | string | undefined,
            legacy: item.name,
            locale
        }),
        summary: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary,
            locale
        }),
        description: resolveI18nTextWithLegacyFallback({
            i18n: item.descriptionI18n as I18nTextLike | string | undefined,
            legacy: item.description,
            locale
        }),
        richDescription:
            item.richDescriptionI18n != null || item.richDescription != null
                ? resolveI18nText(
                      (item.richDescriptionI18n as I18nTextLike | string) ??
                          item.richDescription ??
                          null,
                      locale
                  )
                : undefined,
        type: String(item.type || ''),
        isFeatured: Boolean(item.isFeatured),
        // SPEC-291: manual verification flag. Owner entitlement gating
        // (HAS_VERIFICATION_BADGE) is already applied server-side.
        isVerified: Boolean(item.isVerified),
        // HOS-19: owner-derived, cache-safe flag — whether this accommodation
        // carries a WhatsApp number. The number itself is fetched per-viewer
        // from the protected endpoint; this only decides whether to render the
        // WhatsApp block / upsell at all.
        hasWhatsapp: Boolean(item.hasWhatsapp),
        createdAt: item.createdAt ? String(item.createdAt) : new Date().toISOString(),
        averageRating: Number(item.averageRating || 0),
        reviewsCount: Number(item.reviewsCount || 0),
        featuredImage: featuredImage.url,
        // H-125: `extractFeaturedImageUrl` discards everything but the URL, which
        // is what left the cover photo with a synthetic alt. Read the rich shape.
        ...(featuredImage.alt ? { featuredImageAlt: featuredImage.alt } : {}),
        // HOS-2132: caption + description of the cover feed the lightbox's first
        // slide figcaption, exactly like the gallery items' do.
        ...(featuredImage.caption ? { featuredImageCaption: featuredImage.caption } : {}),
        ...(featuredImage.description
            ? { featuredImageDescription: featuredImage.description }
            : {}),
        // Same reason as the alt above: the cover photo can be somebody else's
        // work, and the credit only reaches the page if it is read out here.
        ...(featuredImage.attribution
            ? { featuredImageAttribution: featuredImage.attribution }
            : {}),
        media: (() => {
            const galleryItems = extractGalleryItems(item);
            // HOS-1022 / HOS-2258: the approved-only normalization is shared with
            // the venue detail page (`normalizeListingVideos`).
            const videos = normalizeListingVideos({ raw: mediaObj?.videos });
            return {
                images: mediaObj?.images ?? extractGalleryUrls(item),
                // Preserve caption/description alongside gallery URLs so
                // photo page and lightbox views can surface them (GAP-078-136).
                galleryItems,
                videos,
                // HOS-2033: own MP4, already gated by the API (approved + owner entitled).
                hostedVideo: readHostedVideo(item.hostedVideo)
            };
        })(),
        // HOS-554: no `location` field here. The public payload's `location` is
        // `{}` — SPEC-097 strips `coordinates` for every non-owner — and the
        // flat `lat`/`lng` this used to read never existed on it in any case
        // (the canonical shape is `location.coordinates.{lat,long}`). Both facts
        // made it a permanent `null` that read like a live coordinate. The one
        // coordinate a public consumer may use is `approximateLocation` below.
        approximateLocation: (() => {
            const aprox = item.approximateLocation as
                | { lat?: number; lng?: number; radiusMeters?: number }
                | undefined;
            if (!aprox || aprox.lat == null || aprox.lng == null || !aprox.radiusMeters) {
                return undefined;
            }
            return {
                lat: Number(aprox.lat),
                lng: Number(aprox.lng),
                radiusMeters: Number(aprox.radiusMeters)
            };
        })(),
        destination: {
            id: String(destinationObj?.id || ''),
            slug: String(destinationObj?.slug || ''),
            name: String(destinationObj?.name || '')
        },
        // CANONICAL: price.price only — never price.amount
        price: priceObj
            ? {
                  price: priceObj.price == null ? null : Number(priceObj.price),
                  currency: priceObj.currency ? String(priceObj.currency) : null,
                  priceFrom:
                      typeof priceObj.priceFrom === 'number' ? priceObj.priceFrom : undefined,
                  priceTo: typeof priceObj.priceTo === 'number' ? priceObj.priceTo : undefined,
                  additionalFees:
                      (priceObj.additionalFees as AccommodationDetailData['price'] extends {
                          additionalFees: infer F;
                      }
                          ? F
                          : never) ?? null,
                  discounts:
                      (priceObj.discounts as AccommodationDetailData['price'] extends {
                          discounts: infer D;
                      }
                          ? D
                          : never) ?? null
              }
            : null,
        extraInfo: extraInfoObj
            ? {
                  capacity: extraInfoObj.capacity == null ? null : Number(extraInfoObj.capacity),
                  bedrooms: extraInfoObj.bedrooms == null ? null : Number(extraInfoObj.bedrooms),
                  beds: extraInfoObj.beds == null ? null : Number(extraInfoObj.beds),
                  bathrooms: extraInfoObj.bathrooms == null ? null : Number(extraInfoObj.bathrooms)
              }
            : null,
        // HOS-2060: house rules moved out of `extraInfo` into `policies`.
        policies: parseListingPolicyValues({ raw: item.policies }),
        seo: seoObj
            ? {
                  title: seoObj.title ? String(seoObj.title) : null,
                  description: seoObj.description ? String(seoObj.description) : null
              }
            : null,
        contactInfo,
        socialNetworks,
        owner: {
            id: String(ownerObj?.id || ''),
            // HOS-2520 AC-2.5: never invent host data. A missing owner stays empty
            // (the page then renders no host section) instead of «Unknown» / today.
            name: ownerObj?.name ? String(ownerObj.name) : '',
            image: ownerObj?.image ? String(ownerObj.image) : null,
            createdAt: ownerObj?.createdAt ? String(ownerObj.createdAt) : null
        },
        // SPEC-018: extract displayWeight from either the join row or the
        // nested entity (API shape varies), then order DESC so the detail
        // page renders the most important amenities/features first.
        //
        // SPEC-266: amenity/feature `name` column was dropped from the catalog.
        // The API now returns `slug` instead. The `name` field in DetailAmenity /
        // DetailFeature is repurposed to hold the slug so that AmenitiesGrid's
        // `translateAmenity(amenity.name)` and FeaturesGrid's `translateFeature`
        // use it as the i18n lookup key:
        //   `accommodations.amenityNames.<slug>` / `accommodations.featureNames.<slug>`
        amenities: (amenitiesArr ?? [])
            .map((a) => {
                const nestedAmenity = a.amenity as Record<string, unknown> | undefined;
                return {
                    amenityId: String(a.amenityId || ''),
                    // SPEC-266: store slug as `name` — used as i18n key in AmenitiesGrid
                    name: String(a.slug ?? nestedAmenity?.slug ?? ''),
                    icon: a.icon ? String(a.icon) : null,
                    isOptional: Boolean(a.isOptional),
                    additionalCost: a.additionalCost == null ? null : Number(a.additionalCost),
                    displayWeight: Number(a.displayWeight ?? nestedAmenity?.displayWeight ?? 50),
                    // HOS-2058: declared relation attributes; anything else reads as undeclared.
                    scope: toAmenityScope(a.scope),
                    availability: toAmenityAvailability(a.availability)
                };
            })
            .sort((a, b) => b.displayWeight - a.displayWeight),
        features: (featuresArr ?? [])
            .map((f) => {
                const nestedFeature = f.feature as Record<string, unknown> | undefined;
                return {
                    featureId: String(f.featureId || ''),
                    // SPEC-266: store slug as `name` — used as i18n key in FeaturesGrid
                    name: String(f.slug ?? nestedFeature?.slug ?? ''),
                    icon: f.icon ? String(f.icon) : null,
                    hostReWriteName: f.hostReWriteName ? String(f.hostReWriteName) : null,
                    comments: f.comments ? String(f.comments) : null,
                    displayWeight: Number(f.displayWeight ?? nestedFeature?.displayWeight ?? 50),
                    // HOS-2058: the FeaturesGrid groups by it.
                    category:
                        f.category == null
                            ? nestedFeature?.category == null
                                ? null
                                : String(nestedFeature.category)
                            : String(f.category)
                };
            })
            .sort((a, b) => b.displayWeight - a.displayWeight),
        faqs: mapDetailFaqs(faqsArr, locale),
        ...readPublicUnits({ item })
    };
}

/**
 * The units and common areas of a complex or hotel (HOS-55). The API already projected them with
 * its public schema, so they travel as they are; `lib/units/unit-group-view.ts` turns them into
 * text. A common listing, or an answer older than the units, gets no `units` at all.
 */
function readPublicUnits({
    item
}: {
    readonly item: Record<string, unknown>;
}): Pick<AccommodationDetailData, 'units'> {
    const fields = item as Partial<AccommodationPublicUnitFields>;
    const family = ACCOMMODATION_FAMILIES.find((value) => value === fields.family) ?? 'SINGLE';
    if (family === 'SINGLE') return {};
    return {
        units: {
            family,
            unitNoun: UNIT_NOUNS.find((value) => value === fields.unitNoun) ?? null,
            unitCount: fields.unitCount ?? 0,
            unitGroups: fields.unitGroups ?? [],
            commonAreas: fields.commonAreas ?? []
        }
    };
}

/**
 * Shape of the `media` JSONB field as returned by the API for list/detail
 * entity endpoints.
 *
 * `extractFeaturedImageUrl` and `extractGalleryUrls` already normalise the
 * nested vs flat variants — this local type exists only so {@link processEntityImages}
 * can warn about partial payloads without reaching for `any`.
 */
interface EntityMediaShape {
    readonly featuredImage?: { readonly url?: string } | string;
    readonly gallery?: ReadonlyArray<{ readonly url?: string } | string>;
}

/**
 * Result returned by {@link processEntityImages} when called with
 * `extract: true`.  Carries the resolved `featuredImage` object (url + optional
 * caption) and the `galleryUrls` array alongside the original item so
 * call-sites can destructure instead of calling `extractFeaturedImage` /
 * `extractGalleryUrls` separately.
 *
 * The `caption` field on `featuredImage` is populated when the API stores the
 * image as a structured `{ url, caption }` object.  Components should prefer
 * `featuredImage.caption` over the entity name as `alt` text for accessibility.
 */
export interface ProcessEntityImagesResult<T extends Record<string, unknown>> {
    /** The original item, unchanged (identity). */
    readonly item: T;
    /**
     * Resolved featured image with URL and optional caption.
     * Falls back to `{ url: fallback }` when no image is found on the entity.
     */
    readonly featuredImage: {
        readonly url: string;
        readonly caption?: string;
        /** Photo credit, already normalised and scheme-checked by `extractFeaturedImage`. */
        readonly attribution?: MediaAttribution;
    };
    /**
     * Resolved gallery URL list.  Empty array when the entity has no gallery.
     */
    readonly galleryUrls: readonly string[];
}

/**
 * Development-time smell detector **and** media extraction helper for API
 * entity responses.
 *
 * ### Smell detection (always active)
 * The API should either return `media.featuredImage` AND `media.gallery`
 * together or omit the whole `media` block. If `media` is present but the
 * `featuredImage` slot is empty, the card falls back to the default
 * placeholder even though the entity clearly has imagery attached (the
 * gallery is non-empty). That inconsistency usually traces back to a
 * backend transform bug or a partially migrated fixture — easy to miss
 * unless we shout about it at dev-time.
 *
 * This helper does NOT throw, and it does NOT short-circuit rendering. It
 * just emits a `warn` line via `webLogger` (which is a no-op in production
 * unless `PUBLIC_ENABLE_LOGGING=true`) so reviewers browsing the site
 * locally see a single, specific breadcrumb in the console.
 *
 * ### Media extraction (opt-in via `extract: true`)
 * When `extract` is `true` the helper returns a
 * {@link ProcessEntityImagesResult} object that carries `featuredImageUrl`
 * and `galleryUrls`.  Pass `fallback` to control the placeholder used when
 * no image is found (defaults to `'/assets/images/placeholder.svg'`).
 *
 * Call-sites that only need the smell-detection side-effect can still call
 * the function without `extract` and get back the original item directly
 * (backward-compatible behaviour).
 *
 * GAP-078-194 (SPEC-078-GAPS T-049).
 *
 * @param item - Raw entity object from the API.
 * @param entity - Label for the warn message (e.g. `'accommodation'`).
 * @param id - Optional entity identifier for the warn message.
 * @param extract - When `true`, also resolve `featuredImageUrl` and
 *   `galleryUrls` and return them alongside `item`.
 * @param fallback - Placeholder URL used when no featured image is found.
 *   Only meaningful when `extract` is `true`.
 * @returns When `extract` is `true`: a {@link ProcessEntityImagesResult}.
 *   Otherwise: the original item, unchanged (identity — kept so call-sites
 *   can chain it inline if they want).
 */
export function processEntityImages<T extends Record<string, unknown>>(args: {
    readonly item: T;
    readonly entity: string;
    readonly id?: string;
    readonly extract?: false;
    readonly fallback?: string;
}): T;
export function processEntityImages<T extends Record<string, unknown>>(args: {
    readonly item: T;
    readonly entity: string;
    readonly id?: string;
    readonly extract: true;
    readonly fallback?: string;
}): ProcessEntityImagesResult<T>;
export function processEntityImages<T extends Record<string, unknown>>({
    item,
    entity,
    id,
    extract = false,
    fallback
}: {
    readonly item: T;
    readonly entity: string;
    readonly id?: string;
    readonly extract?: boolean;
    readonly fallback?: string;
}): T | ProcessEntityImagesResult<T> {
    const media = item.media as EntityMediaShape | undefined;

    if (media) {
        const hasFeatured =
            typeof media.featuredImage === 'string'
                ? media.featuredImage.length > 0
                : typeof media.featuredImage?.url === 'string' &&
                  media.featuredImage.url.length > 0;

        if (!hasFeatured) {
            const galleryLength = Array.isArray(media.gallery) ? media.gallery.length : 0;

            webLogger.warn(
                `[transforms] ${entity}${id ? `#${id}` : ''}: media present but featuredImage missing (gallery=${galleryLength}). Backend data-shape smell — check the API transform.`
            );
        }
    }

    if (!extract) return item;

    return {
        item,
        featuredImage: extractFeaturedImage(item, { fallback }),
        galleryUrls: extractGalleryUrls(item)
    };
}

// --- Event Detail Page ---

/**
 * Transforms a raw API event response (from getBySlug) into
 * EventDetailData for the event detail page.
 *
 * All fields default gracefully — missing API fields produce undefined/null
 * rather than throwing, so older API payloads remain renderable.
 *
 * @param item - Raw event object from the API (getBySlug response)
 * @returns Typed EventDetailData for the event detail page components
 */
/**
 * Transforms a raw API host dashboard response into HostDashboardData
 * for the HostDashboard React island.
 *
 * Drops `archived` from properties (not shown in the summary),
 * maps `unreadConversations` → `unreadCount`, and synthesizes
 * `quickActions` for the host's self-service shortcuts.
 *
 * @param item - Raw dashboard response from the API's host dashboard endpoint
 * @returns Typed HostDashboardData for the HostDashboard component
 *
 * @example
 * ```ts
 * const apiResult = await hostDashboardApi.get();
 * if (apiResult.ok) {
 *   const data = transformHostDashboard({ item: apiResult.data });
 * }
 * ```
 */
export function transformHostDashboard({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').HostDashboardData {
    const properties = item.properties as Record<string, unknown> | undefined;
    const plan = item.plan as Record<string, unknown> | null | undefined;

    return {
        propertySummary: {
            total: Number(properties?.total ?? 0),
            published: Number(properties?.published ?? 0),
            draft: Number(properties?.draft ?? 0)
        },
        planInfo: plan
            ? {
                  name: String(plan.name ?? ''),
                  status: String(plan.status ?? ''),
                  subscriptionStatus:
                      typeof plan.subscriptionStatus === 'string' ? plan.subscriptionStatus : null,
                  serviceEndsAt: typeof plan.serviceEndsAt === 'string' ? plan.serviceEndsAt : null,
                  isTrial: Boolean(plan.isTrial)
              }
            : null,
        planUnavailable: item.planUnavailable === true,
        unreadCount: Number(item.unreadConversations ?? 0),
        quickActions: [
            { label: 'Mis alojamientos', href: 'mi-cuenta/propiedades', icon: 'building' },
            { label: 'Promociones', href: 'mi-cuenta/promociones', icon: 'megaphone' },
            { label: 'Mensajes', href: 'mi-cuenta/consultas', icon: 'chat-dots' },
            { label: 'Suscripción', href: 'mi-cuenta/suscripcion', icon: 'credit-card' }
        ]
    };
}

// --- Host Analytics Transforms (SPEC-207) ---

/**
 * Transforms raw per-accommodation view counts into ranked ViewsWidget data.
 *
 * Crosses the views endpoint response (entityId + counts) with a pre-built
 * id→name map from the accommodations list, sorts by total descending, and
 * returns the typed AccommodationViewsData for the ViewsWidget.
 *
 * @param views - Raw array from GET /views/accommodations/me
 * @param names - Map of accommodation id → display name
 * @param window - The time window the data covers ('7d' | '30d')
 * @returns Typed AccommodationViewsData for the ViewsWidget component
 */
export function transformAccommodationViews({
    views,
    names,
    window
}: {
    readonly views: ReadonlyArray<Record<string, unknown>>;
    readonly names: ReadonlyMap<string, string>;
    readonly window: '7d' | '30d';
}): import('./types').AccommodationViewsData {
    const items = views
        .map((entry) => {
            const accommodationId = String(entry.entityId ?? '');
            return {
                accommodationId,
                name: names.get(accommodationId) ?? '',
                total: Number(entry.total ?? 0),
                unique: Number(entry.unique ?? 0)
            };
        })
        .sort((a, b) => b.total - a.total);
    return { window, items };
}

/**
 * Transforms raw favorites-breakdown API array into per-accommodation data for
 * the FavoritesWidget.
 *
 * Crosses each `{accommodationId, slug, bookmarkCount}` wire item with the
 * id→name map (falls back to slug when the name is not in the map), then sorts
 * descending by bookmarkCount — mirroring `transformAccommodationViews`.
 *
 * @param favorites - Raw array from GET /accommodations/my/favorites-breakdown
 * @param names - Map of accommodation id → display name
 * @returns Typed FavoritesBreakdownData for the FavoritesWidget component
 */
export function transformFavoritesBreakdown({
    favorites,
    names
}: {
    readonly favorites: ReadonlyArray<Record<string, unknown>>;
    readonly names: ReadonlyMap<string, string>;
}): import('./types').FavoritesBreakdownData {
    const items = favorites
        .map((entry) => {
            const accommodationId = String(entry.accommodationId ?? '');
            const slug = String(entry.slug ?? '');
            return {
                accommodationId,
                name: names.get(accommodationId) ?? slug,
                bookmarkCount: Number(entry.bookmarkCount ?? 0)
            };
        })
        .sort((a, b) => b.bookmarkCount - a.bookmarkCount);
    return { items };
}

/**
 * Transforms the raw daily-series API payload into typed HostViewDailySeriesData
 * for the ViewsWidget line chart.
 *
 * The server already gap-fills missing days and returns items in chronological
 * order (oldest → newest), so this transform is a typed pass-through with
 * defensive field extraction. Do NOT re-sort — preserve server order.
 *
 * @param series - Raw response from GET /views/accommodations/me/daily-series
 * @returns Typed HostViewDailySeriesData for the ViewsWidget chart
 */
export function transformViewsDailySeries({
    series
}: {
    readonly series: Record<string, unknown>;
}): import('./types').HostViewDailySeriesData {
    const rawWindow = series.window;
    const window: '7d' | '30d' = rawWindow === '7d' ? '7d' : '30d';
    const rawItems = Array.isArray(series.items) ? series.items : [];
    const items = rawItems.map((entry: unknown) => {
        const e = entry as Record<string, unknown>;
        return {
            date: String(e.date ?? ''),
            total: Number(e.total ?? 0)
        };
    });
    return { window, items };
}

/**
 * Transforms raw API response into response rate data for the ResponseRateWidget.
 *
 * @param item - Raw API response from the host analytics response-rate endpoint
 * @returns Typed ResponseRateData for the ResponseRateWidget component
 */
export function transformResponseRate({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').ResponseRateData {
    return {
        responseRatePct: Number(item.responseRatePct ?? 0),
        avgResponseTimeMinutes:
            item.avgResponseTimeMinutes == null ? null : Number(item.avgResponseTimeMinutes)
    };
}

/**
 * Transforms raw API response into monthly inquiry trend data for the InquiryTrendWidget.
 *
 * @param item - Raw API response from the host analytics inquiries endpoint
 * @returns Typed InquiryTrendData for the InquiryTrendWidget component
 */
export function transformInquiryTrend({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').InquiryTrendData {
    const rawMonths = item.months as ReadonlyArray<Record<string, unknown>> | undefined;

    return {
        months: (rawMonths ?? []).map((entry) => ({
            month: String(entry.month ?? ''),
            count: Number(entry.count ?? 0)
        }))
    };
}

/**
 * Transforms raw API response into market comparison data for the MarketComparisonWidget.
 *
 * @param item - Raw API response from the host analytics market-comparison endpoint
 * @returns Typed MarketComparisonData for the MarketComparisonWidget component
 */
export function transformMarketComparison({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').MarketComparisonData {
    // Backend wraps the array under `comparisons` (HostMarketComparisonSchema);
    // the widget consumes `data.items`, so we map the wire key to the widget key.
    const rawItems = item.comparisons as ReadonlyArray<Record<string, unknown>> | undefined;

    return {
        items: (rawItems ?? []).map((entry) => ({
            accommodationId: String(entry.accommodationId ?? ''),
            accommodationName: String(entry.accommodationName ?? ''),
            accommodationType: String(entry.accommodationType ?? ''),
            destinationName: entry.destinationName == null ? null : String(entry.destinationName),
            yourRating: entry.yourRating == null ? null : Number(entry.yourRating),
            yourReviews: Number(entry.yourReviews ?? 0),
            destinationAvgRating:
                entry.destinationAvgRating == null ? null : Number(entry.destinationAvgRating),
            yourPrice: entry.yourPrice == null ? null : Number(entry.yourPrice),
            destinationAvgPrice:
                entry.destinationAvgPrice == null ? null : Number(entry.destinationAvgPrice)
        }))
    };
}

export function toEventDetailProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): EventDetailData {
    // --- Identity ---
    const id = String(item.id || '');
    if (!id) {
        webLogger.warn(
            'transforms.toEventDetailProps: event has no UUID id — FavoriteButton entityId will be empty',
            { slug: String(item.slug || '') }
        );
    }

    // --- Tags ---
    const rawTags = item.tags;
    const tags: readonly string[] = Array.isArray(rawTags) ? rawTags.map(String) : [];

    // --- Dates ---
    const dateObj = item.date as { start?: string; end?: string; precision?: string } | undefined;
    const startDate = String(dateObj?.start || item.startDate || '');
    const endDate = dateObj?.end
        ? String(dateObj.end)
        : item.endDate
          ? String(item.endDate)
          : undefined;
    const isAllDay = Boolean(item.isAllDay);
    // HOS-280: precision lives nested at item.date.precision (same level as
    // start/end), NOT at the top level — unlike isAllDay above, which reads
    // from item.isAllDay (a separate pre-existing inconsistency, not one to
    // replicate here).
    const precision: EventDetailData['precision'] =
        dateObj?.precision === 'MONTH' ? 'MONTH' : 'EXACT';

    // --- Status flags ---
    const isCancelled = Boolean(item.isCancelled);
    const isRescheduled = Boolean(item.isRescheduled);
    const isPast = startDate ? new Date(startDate) < new Date() : false;
    // A past date does not change the scheduling status; schema.org has no EventCompleted.
    const eventStatus: EventDetailData['eventStatus'] = isCancelled
        ? 'EventCancelled'
        : isRescheduled
          ? 'EventRescheduled'
          : 'EventScheduled';

    // --- Media ---
    const { featuredImage, galleryUrls } = processEntityImages({
        item,
        entity: 'event',
        id: String(item.slug || id),
        extract: true,
        fallback: '/assets/images/placeholder-event.svg'
    });

    // Build gallery with alt text. Use name as fallback alt.
    // HOS-802: `?? item.title` is deliberately kept here — some legacy event
    // rows only ever had a `title` field, never a `name` one, and this
    // detail transform is the sole call site that carries that extra rung.
    const eventName = resolveI18nTextWithLegacyFallback({
        i18n: item.nameI18n as I18nTextLike | string | undefined,
        legacy: item.name ?? item.title,
        locale
    });
    const mediaObj = item.media as
        | {
              gallery?: ReadonlyArray<{
                  url?: string;
                  caption?: string;
              }>;
          }
        | undefined;

    const gallery: ReadonlyArray<EventDetailData['gallery'][number]> =
        mediaObj?.gallery && mediaObj.gallery.length > 0
            ? mediaObj.gallery
                  .filter((g) => g.url)
                  .map((g) => ({
                      url: String(g.url),
                      alt: g.caption || eventName,
                      caption: g.caption
                  }))
            : galleryUrls.map((url) => ({ url, alt: eventName }));

    // --- Location ---
    const locationObj = item.location as Record<string, unknown> | undefined;
    const locationName = String(
        locationObj?.placeName || locationObj?.name || locationObj?.venueName || ''
    );
    const locationCity = String(locationObj?.city || '');
    const locationStreet = String(locationObj?.street || '');
    const locationNumber = String(locationObj?.number || '');
    const locationFloor = String(locationObj?.floor || '');
    const locationApartment = String(locationObj?.apartment || '');

    const addressParts = [
        locationStreet && locationNumber ? `${locationStreet} ${locationNumber}` : locationStreet,
        locationFloor ? `Piso ${locationFloor}` : '',
        locationApartment ? `Dpto. ${locationApartment}` : ''
    ].filter(Boolean);
    const fullAddress = addressParts.length > 0 ? addressParts.join(', ') : undefined;

    const coordsRaw = locationObj?.coordinates as
        | { lat?: string | number; lng?: string | number; long?: string | number }
        | undefined;
    const coordLat = coordsRaw?.lat == null ? null : Number(coordsRaw.lat);
    const coordLng =
        coordsRaw?.lng == null
            ? coordsRaw?.long == null
                ? null
                : Number(coordsRaw.long)
            : Number(coordsRaw.lng);
    const coordinates =
        coordLat !== null && coordLng !== null && !Number.isNaN(coordLat) && !Number.isNaN(coordLng)
            ? { lat: coordLat, lng: coordLng }
            : null;

    // --- Pricing ---
    // The public API response exposes the price block under `pricing` (matches
    // EventPriceSchema). Older shapes used `price`, so we accept both for
    // forward-compatibility.
    const priceObj = (item.pricing ?? item.price) as Record<string, unknown> | undefined;
    const hasPriceData = priceObj != null;
    const pricingIsFree = hasPriceData
        ? Boolean(priceObj.isFree ?? (priceObj.amount == null && priceObj.price == null))
        : true;

    const rawPrice = priceObj?.amount == null ? priceObj?.price : priceObj.amount;
    const flatPrice = rawPrice == null ? undefined : Number(rawPrice);

    const earlyBirdDeadlineRaw = priceObj?.earlyBirdDeadline
        ? String(priceObj.earlyBirdDeadline)
        : undefined;
    const earlyBirdIsUpcoming = earlyBirdDeadlineRaw
        ? new Date(earlyBirdDeadlineRaw) > new Date()
        : false;

    const pricing: EventDetailData['pricing'] = {
        price: flatPrice,
        priceFrom: priceObj?.priceFrom == null ? undefined : Number(priceObj.priceFrom),
        priceTo: priceObj?.priceTo == null ? undefined : Number(priceObj.priceTo),
        currency: priceObj?.currency ? String(priceObj.currency) : 'ARS',
        isFree: pricingIsFree,
        earlyBirdPrice:
            earlyBirdIsUpcoming && priceObj?.earlyBirdPrice != null
                ? Number(priceObj.earlyBirdPrice)
                : undefined,
        earlyBirdDeadline: earlyBirdIsUpcoming ? earlyBirdDeadlineRaw : undefined,
        groupDiscountThreshold:
            priceObj?.groupDiscountThreshold == null
                ? undefined
                : Number(priceObj.groupDiscountThreshold),
        groupDiscountPercent:
            priceObj?.groupDiscountPercent == null
                ? undefined
                : Number(priceObj.groupDiscountPercent),
        pricePerGroup: priceObj?.pricePerGroup == null ? undefined : Number(priceObj.pricePerGroup)
    };

    // --- Organizer ---
    const organizerObj = item.organizer as Record<string, unknown> | undefined;
    let organizer: EventDetailData['organizer'];

    if (organizerObj && String(organizerObj.name || '')) {
        const contactRaw = organizerObj.contactInfo as Record<string, unknown> | undefined;
        const socialRaw = organizerObj.socialNetworks as Record<string, unknown> | undefined;

        organizer = {
            name: String(organizerObj.name),
            slug: organizerObj.slug ? String(organizerObj.slug) : undefined,
            description: organizerObj.description ? String(organizerObj.description) : undefined,
            logo: organizerObj.logo ? String(organizerObj.logo) : undefined,
            contactInfo:
                contactRaw && (contactRaw.email || contactRaw.phone || contactRaw.website)
                    ? {
                          email: contactRaw.email ? String(contactRaw.email) : undefined,
                          phone: contactRaw.phone ? String(contactRaw.phone) : undefined,
                          website: contactRaw.website ? String(contactRaw.website) : undefined
                      }
                    : undefined,
            socialNetworks:
                socialRaw &&
                (socialRaw.facebook ||
                    socialRaw.instagram ||
                    socialRaw.twitter ||
                    socialRaw.youtube ||
                    socialRaw.linkedin)
                    ? {
                          facebook: socialRaw.facebook ? String(socialRaw.facebook) : undefined,
                          instagram: socialRaw.instagram ? String(socialRaw.instagram) : undefined,
                          twitter: socialRaw.twitter ? String(socialRaw.twitter) : undefined,
                          youtube: socialRaw.youtube ? String(socialRaw.youtube) : undefined,
                          linkedin: socialRaw.linkedin ? String(socialRaw.linkedin) : undefined
                      }
                    : undefined
        };
    }

    // --- Author (HOS-375 G-7) ---
    // Distinct from the organizer above: the organizer runs the event, the
    // author is the contributor who wrote it up and the only one with a public
    // page at `/autores/<slug>/`.
    const authorObj = item.author as Record<string, unknown> | undefined;
    let author: EventDetailData['author'];

    if (authorObj?.id) {
        // `displayName` is the ONLY name this payload carries: every public event
        // route strips its response through `EventPublicSchema`, whose `author` is
        // the narrow `EventAuthorPublicSchema` (id, displayName, slug, image).
        // `firstName`/`lastName` are deliberately NOT exposed — an author who never
        // set a display name gets no byline rather than having their legal name
        // published. Posts now follow the same rule: `PostPublicSchema.author` is
        // the equally narrow `PostAuthorPublicSchema`, and `toArticleCardProps`
        // above resolves the byline the same way.
        const authorName = String(authorObj.displayName || '').trim();

        // An author with no resolvable name would render an empty byline —
        // worse than none at all, so it is dropped entirely.
        if (authorName) {
            author = {
                id: String(authorObj.id),
                name: authorName,
                slug: authorObj.slug ? String(authorObj.slug) : null
            };
        }
    }

    // --- SEO ---
    const seoObj = item.seo as Record<string, unknown> | undefined;
    const rawKeywords = seoObj?.keywords;
    const seo: EventDetailData['seo'] = {
        title: seoObj?.title ? String(seoObj.title) : undefined,
        description: seoObj?.description ? String(seoObj.description) : undefined,
        keywords: Array.isArray(rawKeywords) ? rawKeywords.map(String) : undefined
    };
    // HOS-3170: translated overrides, read per locale by the page (never Spanish).
    const seoI18n: EventDetailData['seoI18n'] = {
        en: resolveSeoOverride({ locale: 'en', seoI18n: item.seoI18n }),
        pt: resolveSeoOverride({ locale: 'pt', seoI18n: item.seoI18n })
    };

    // --- Contact (event-level, not organizer) ---
    const contactObj = item.contact as Record<string, unknown> | undefined;

    return {
        id,
        slug: String(item.slug || ''),
        name: eventName,
        summary: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary ?? item.description,
            locale
        }),
        description: resolveI18nTextWithLegacyFallback({
            i18n: item.descriptionI18n as I18nTextLike | string | undefined,
            legacy: item.description,
            locale
        }),
        contentHtml: item.contentHtml ? String(item.contentHtml) : undefined,
        category: String(item.category || ''),
        isFeatured: Boolean(item.isFeatured),
        tags,
        startDate,
        endDate,
        isAllDay,
        precision,
        pricing,
        featuredImage,
        gallery,
        location: {
            name: locationName || undefined,
            city: locationCity || undefined,
            fullAddress,
            coordinates
        },
        organizer,
        author,
        contactEmail: contactObj?.email
            ? String(contactObj.email)
            : item.contactEmail
              ? String(item.contactEmail)
              : undefined,
        contactPhone: contactObj?.phone
            ? String(contactObj.phone)
            : item.contactPhone
              ? String(item.contactPhone)
              : undefined,
        contactWebsite: contactObj?.website
            ? String(contactObj.website)
            : item.contactWebsite
              ? String(item.contactWebsite)
              : undefined,
        seo,
        seoI18n,
        isCancelled,
        isRescheduled,
        isPast,
        eventStatus
    };
}

// --- Accommodation Editor Transforms (SPEC-208) ---

import {
    extractAmenityAttributes,
    toAmenityAvailability,
    toAmenityScope
} from './amenity-attributes';
import type {
    AccommodationEditData,
    AccommodationVideoEntry,
    AmenityData,
    DestinationData,
    MediaImage
} from './types';

/**
 * What the editor needs to know about a complex or hotel (HOS-55). Empty for a
 * common listing, so its editor data does not change.
 */
function readUnitListingFacts({
    item
}: {
    readonly item: Record<string, unknown>;
}): Pick<AccommodationEditData, 'family' | 'unitNoun' | 'hasReadyUnit'> {
    const family = ACCOMMODATION_FAMILIES.find((value) => value === item.family);
    if (family === undefined || family === 'SINGLE') return {};
    return {
        family,
        unitNoun: UNIT_NOUNS.find((value) => value === item.unitNoun) ?? null,
        hasReadyUnit: item.hasReadyUnit === true
    };
}

/**
 * Transforms a raw API accommodation object into AccommodationEditData
 * for the web editor form.
 *
 * Handles both relation-join amenities/features (objects with nested amenity/feature)
 * and plain ID arrays. Price is extracted from the nested `price.price` or
 * `price.amount` shape.
 *
 * @param item - Raw accommodation object from the protected GET endpoint
 * @returns Typed AccommodationEditData for the editor form
 */
export function transformAccommodationEdit({
    item
}: {
    readonly item: Record<string, unknown>;
}): AccommodationEditData {
    const priceObj = item.price as
        | { price?: number; amount?: number; currency?: string }
        | undefined;

    const amenitiesArr = item.amenities as
        | readonly (Record<string, unknown> | string)[]
        | undefined;
    const featuresArr = item.features as readonly (Record<string, unknown> | string)[] | undefined;

    // Coordinates live under location.coordinates.lat / location.coordinates.long (strings in DB)
    // Address fields (street/number/floor/apartment, G7 smoke H-117) live as
    // sibling keys of `coordinates` on the same `location` JSONB group.
    const locationObj = item.location as
        | {
              coordinates?: { lat?: string | number; long?: string | number };
              street?: string | null;
              number?: string | null;
              floor?: string | null;
              apartment?: string | null;
          }
        | null
        | undefined;
    const coordLat = locationObj?.coordinates?.lat;
    const coordLong = locationObj?.coordinates?.long;
    const latitude = coordLat != null && String(coordLat).length > 0 ? Number(coordLat) : null;
    const longitude = coordLong != null && String(coordLong).length > 0 ? Number(coordLong) : null;

    // Capacity lives under extraInfo (capacity → maxGuests, bedrooms, bathrooms, beds).
    // The minimum stay is a house rule since HOS-2060 (`policies.minNights`).
    const extraInfo = item.extraInfo as
        | {
              capacity?: number | null;
              bedrooms?: number | null;
              bathrooms?: number | null;
              beds?: number | null;
          }
        | null
        | undefined;

    // SEO override (G7 smoke, H-121). `seo` is `.strip()`ped by the domain
    // SeoSchema, so unknown legacy keys (e.g. `keywords`) never surface here.
    const seoObj = item.seo as
        | { title?: string | null; description?: string | null }
        | null
        | undefined;

    // Embedded videos (G7 smoke, H-121). Composed on read at `media.videos`
    // (accommodation.media-read.ts) from the domain `videos` column.
    const mediaObj = item.media as
        | { videos?: readonly Record<string, unknown>[] }
        | null
        | undefined;
    const videos: readonly AccommodationVideoEntry[] = Array.isArray(mediaObj?.videos)
        ? mediaObj.videos
              .filter(
                  (v): v is Record<string, unknown> & { url: string } => typeof v.url === 'string'
              )
              .map((v) => ({
                  url: v.url,
                  ...(typeof v.caption === 'string' ? { caption: v.caption } : {}),
                  ...(typeof v.description === 'string' ? { description: v.description } : {})
              }))
        : [];

    return {
        ...readUnitListingFacts({ item }),
        id: String(item.id ?? ''),
        slug: String(item.slug ?? ''),
        publicationStatus: String(item.publicationStatus ?? 'DRAFT'),
        ownerId: String(item.ownerId ?? ''),
        name: String(item.name ?? ''),
        summary: String(item.summary ?? ''),
        description: String(item.description ?? ''),
        type: String(item.type ?? ''),
        destinationId: String(item.destinationId ?? ''),
        latitude: Number.isFinite(latitude) ? latitude : null,
        longitude: Number.isFinite(longitude) ? longitude : null,
        street: String(locationObj?.street ?? ''),
        number: String(locationObj?.number ?? ''),
        floor: String(locationObj?.floor ?? ''),
        apartment: String(locationObj?.apartment ?? ''),
        locationDuplicate: item.locationDuplicate === true,
        locationException: parseLocationException({ raw: item.locationException }),
        maxGuests: extraInfo?.capacity == null ? null : Number(extraInfo.capacity),
        bedrooms: extraInfo?.bedrooms == null ? null : Number(extraInfo.bedrooms),
        bathrooms: extraInfo?.bathrooms == null ? null : Number(extraInfo.bathrooms),
        beds: extraInfo?.beds == null ? null : Number(extraInfo.beds),
        policies: parseListingPolicyValues({ raw: item.policies }),
        seoTitle: String(seoObj?.title ?? ''),
        seoDescription: String(seoObj?.description ?? ''),
        // The values the PUBLIC page falls back to when the overrides above are
        // empty, computed with the public page's own rule so the editor cannot
        // preview one thing and publish another (HOS-792).
        //
        // Two deliberate differences from `name`/`summary` a few lines up:
        // those are the raw columns the host edits, while these resolve
        // `nameI18n`/`summaryI18n` exactly as `transformAccommodationDetail`
        // does. And the locale is pinned to `SEO_SOURCE_LOCALE`, not the UI
        // locale — the override only applies on `es`, so that is the page whose
        // fallback is being previewed even when the host edits in English.
        seoTitleDefault: resolveI18nTextWithLegacyFallback({
            i18n: item.nameI18n as I18nTextLike | string | undefined,
            legacy: item.name,
            locale: SEO_SOURCE_LOCALE
        }).trim(),
        seoDescriptionDefault: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary,
            locale: SEO_SOURCE_LOCALE
        }).trim(),
        videos,
        basePrice:
            priceObj?.price == null
                ? priceObj?.amount == null
                    ? null
                    : Number(priceObj.amount)
                : Number(priceObj.price),
        currency: priceObj?.currency == null ? null : String(priceObj.currency),
        isAvailable: item.isAvailable == null ? true : Boolean(item.isAvailable),
        isFeatured: item.isFeatured == null ? false : Boolean(item.isFeatured),
        featuredByEntitlement:
            item.featuredByEntitlement == null ? false : Boolean(item.featuredByEntitlement),
        amenityIds: extractIdList(amenitiesArr, 'amenityId', 'amenity'),
        amenityAttributes: extractAmenityAttributes(amenitiesArr),
        featureIds: extractIdList(featuresArr, 'featureId', 'feature'),
        // Phase B: contact info (flat HTTP fields from the domain contactInfo object)
        phone: String(
            (item.phone as string) ??
                ((item.contactInfo as Record<string, unknown> | undefined)
                    ?.mobilePhone as string) ??
                ''
        ),
        whatsapp: String(
            (item.whatsapp as string) ??
                ((item.contactInfo as Record<string, unknown> | undefined)?.whatsapp as string) ??
                ''
        ),
        // HOS-2042: the landline lives in `contactInfo.workPhone`; the flat
        // `landlinePhone` key is only what the editor form and PATCH body use.
        landlinePhone: String(
            (item.landlinePhone as string) ??
                ((item.contactInfo as Record<string, unknown> | undefined)?.workPhone as string) ??
                ''
        ),
        email: String(
            (item.email as string) ??
                ((item.contactInfo as Record<string, unknown> | undefined)
                    ?.personalEmail as string) ??
                ''
        ),
        website: String(
            (item.website as string) ??
                ((item.contactInfo as Record<string, unknown> | undefined)?.website as string) ??
                ''
        ),
        // Phase B: social networks (flat HTTP fields from the domain socialNetworks object)
        facebookUrl: String(
            (item.facebook as string) ??
                ((item.socialNetworks as Record<string, unknown> | undefined)
                    ?.facebook as string) ??
                ''
        ),
        instagramUrl: String(
            (item.instagram as string) ??
                ((item.socialNetworks as Record<string, unknown> | undefined)
                    ?.instagram as string) ??
                ''
        ),
        twitterUrl: String(
            (item.twitter as string) ??
                ((item.socialNetworks as Record<string, unknown> | undefined)?.twitter as string) ??
                ''
        ),
        linkedinUrl: String(
            (item.linkedin as string) ??
                ((item.socialNetworks as Record<string, unknown> | undefined)
                    ?.linkedIn as string) ??
                ''
        ),
        tiktokUrl: String(
            (item.tiktok as string) ??
                ((item.socialNetworks as Record<string, unknown> | undefined)?.tiktok as string) ??
                ''
        ),
        youtubeUrl: String(
            (item.youtube as string) ??
                ((item.socialNetworks as Record<string, unknown> | undefined)?.youtube as string) ??
                ''
        )
    };
}

/**
 * Extracts a list of string IDs from relation entries, tolerating the four
 * shapes the API emits for the same relation:
 *  - junction projection — `{ amenityId, slug, … }` (public `getBySlug`)
 *  - relation join — `{ amenity: { id, … } }`
 *  - catalog projection — `{ id, slug, … }` (protected `getById`, HOS-321;
 *    `AmenityProtectedSchema` / `FeatureProtectedSchema` key the catalog row
 *    by `id`, so without this branch the editor read an empty selection)
 *  - plain string ids
 *
 * The fallback order is deliberate and load-bearing, not incidental: `idKey`
 * and `nestedKey` are the CALLER's explicit statement of which field holds the
 * relation's id, so they must win over the generic `entry.id`. A payload can
 * legitimately carry both (a junction row with its own `id`), and picking
 * `entry.id` there would yield a well-formed but WRONG id list — which the
 * exact-set junction sync would then act on destructively. Reordering these
 * requires a matching change at both call sites.
 */
function extractIdList(
    items: readonly (Record<string, unknown> | string)[] | undefined,
    idKey: string,
    nestedKey: string
): readonly string[] {
    if (!items) return [];
    return items
        .map((entry) => {
            if (typeof entry === 'string') return entry;
            const nested = entry[nestedKey] as Record<string, unknown> | undefined;
            return String(entry[idKey] ?? nested?.id ?? entry.id ?? '');
        })
        .filter((id) => id.length > 0);
}

/**
 * Transforms a list of raw amenity or feature catalog objects into AmenityData[].
 *
 * SPEC-266: the `name` column was dropped from the amenities/features catalog.
 * The display label is now resolved via the `accommodations` i18n namespace:
 * - For `kind = 'amenity'`: key `accommodations.amenityNames.<slug>`
 * - For `kind = 'feature'`: key `accommodations.featureNames.<slug>`
 * The `slug` field from the API response is stored in `AmenityData.slug` so
 * that client-side components can re-resolve the label with the correct locale.
 *
 * Grouping value (BETA-133, HOS-2058): amenities carry it under `type` (an
 * `AmenitiesTypeEnum` member, e.g. `"SERVICES"`) and have no `category` key;
 * features carry it under `category` (a `FeatureCategoryEnum` member, e.g.
 * `"VIEW"`, nullable while release N backfills it) and have no `type`. So
 * `item.type ?? item.category` resolves the right field for either kind; a
 * feature with no category yet maps to `null`, which the editor groups under
 * a catch-all bucket.
 *
 * @param items - Raw catalog objects from the public amenities / features endpoint
 * @returns Typed AmenityData array for the editor's checkbox group
 */
export function transformAmenityList({
    items
}: {
    readonly items: readonly Record<string, unknown>[];
}): readonly AmenityData[] {
    return items.map((item) => {
        const slug = String(item.slug ?? '');
        const rawCategory = item.type ?? item.category;
        return {
            id: String(item.id ?? ''),
            slug,
            category: rawCategory == null ? null : String(rawCategory),
            // HOS-2061: featured-first ordering in the catalog picker.
            isFeatured: item.isFeatured === true,
            ...(typeof item.displayWeight === 'number' ? { displayWeight: item.displayWeight } : {})
        };
    });
}

/**
 * Transforms a list of raw destination objects into DestinationData[].
 *
 * @param items - Raw destination objects from the public destinations endpoint
 * @returns Typed DestinationData array for the editor's destination select
 */
export function transformDestinationList({
    items
}: {
    readonly items: readonly Record<string, unknown>[];
}): readonly DestinationData[] {
    return items.map((item) => ({
        id: String(item.id ?? ''),
        name: String(item.name ?? ''),
        path: String(item.path ?? '')
    }));
}

/**
 * Result of `transformAccommodationMedia`.
 */
export interface AccommodationMediaResult {
    readonly featuredImage: MediaImage | null;
    readonly gallery: readonly MediaImage[];
}

/**
 * Extracts the raw media field from an API accommodation response and converts
 * it into the `MediaImage` shape used by the editor's PhotoSection component.
 *
 * Only `url` is guaranteed; `publicId`, `width`, and `height` are seeded with
 * empty/zero values when the stored domain image does not carry them. The
 * display logic in PhotoSection only requires `url`.
 *
 * NEVER passes raw API data to components (project rule). Always use this
 * transform as the bridge from the API response to the editor props.
 *
 * @param item - Raw accommodation object from the protected GET endpoint
 * @returns `{ featuredImage, gallery }` shaped for AccommodationEditor props
 */
export function transformAccommodationMedia({
    item
}: {
    readonly item: Record<string, unknown>;
}): AccommodationMediaResult {
    const media = item.media as
        | {
              featuredImage?: {
                  url?: string;
                  publicId?: string;
                  width?: number;
                  height?: number;
              } | null;
              gallery?: ReadonlyArray<{
                  url?: string;
                  publicId?: string;
                  width?: number;
                  height?: number;
              }>;
          }
        | null
        | undefined;

    const toMediaImage = (
        img: { url?: string; publicId?: string; width?: number; height?: number } | null | undefined
    ): MediaImage | null => {
        if (!img?.url) return null;
        return {
            url: img.url,
            publicId: img.publicId ?? '',
            width: img.width ?? 0,
            height: img.height ?? 0
        };
    };

    const featuredImage = toMediaImage(media?.featuredImage);
    const gallery: readonly MediaImage[] = (media?.gallery ?? [])
        .map(toMediaImage)
        .filter((img): img is MediaImage => img !== null);

    return { featuredImage, gallery };
}

// --- Accommodation Translation Transforms (SPEC-212) ---

import type {
    AccommodationTranslationData,
    I18nFieldValues,
    TranslatableFieldStatus
} from './types';

/**
 * Extracts an I18nFieldValues object from a raw i18n jsonb field.
 * Treats empty strings as null (no content for that locale).
 */
function extractI18nField(raw: unknown): I18nFieldValues {
    const obj = raw as Record<string, unknown> | null | undefined;
    const toVal = (v: unknown): string | null => {
        if (v == null) return null;
        const s = String(v);
        return s.length > 0 ? s : null;
    };
    return {
        es: toVal(obj?.es),
        en: toVal(obj?.en),
        pt: toVal(obj?.pt)
    };
}

/**
 * Reads a plain content column, normalising blank values to `null`.
 *
 * Whitespace counts as absent: `loadTranslatableFields` on the API side skips any
 * field whose source value trims to empty, so a whitespace-only column would make
 * the panel promise a translation the backend will never attempt.
 */
function extractPlainField(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
}

/**
 * Builds one field's {@link TranslatableFieldStatus} from the raw API item.
 */
function extractFieldStatus(rawI18n: unknown, rawPlain: unknown): TranslatableFieldStatus {
    return { locales: extractI18nField(rawI18n), plain: extractPlainField(rawPlain) };
}

/**
 * Extracts translation status data from a raw accommodation API response.
 *
 * Returns an {@link AccommodationTranslationData} object that the accommodation
 * translations page uses (HOS-2658: only to decide its redirect to the hub) — WITHOUT touching or polluting
 * {@link AccommodationEditData}, which exclusively drives the PATCH diff.
 *
 * BETA-199: `richDescription` is the premium pair, so the protected GET omits BOTH
 * of its keys when the owner's plan does not include it. That absence is what
 * `null` encodes here, and it is deliberately distinguished from "present but
 * empty" (an entitled owner who has not written one yet) — the panel hides the row
 * in the first case and shows it as having no source content in the second. Only
 * the presence of the KEY separates them, so this checks membership rather than
 * truthiness.
 *
 * @param item - Raw accommodation object from the protected GET endpoint
 * @returns Per-field translation status for the four translatable fields
 */
export function transformAccommodationTranslations({
    item
}: {
    readonly item: Record<string, unknown>;
}): AccommodationTranslationData {
    const richDescriptionExposed = 'richDescriptionI18n' in item || 'richDescription' in item;

    return {
        name: extractFieldStatus(item.nameI18n, item.name),
        summary: extractFieldStatus(item.summaryI18n, item.summary),
        description: extractFieldStatus(item.descriptionI18n, item.description),
        richDescription: richDescriptionExposed
            ? extractFieldStatus(item.richDescriptionI18n, item.richDescription)
            : null
    };
}

// --- Owner Promotions Transforms (SPEC-205) ---

/**
 * Transforms a raw API owner-promotion record into a typed `OwnerPromotionData` object.
 *
 * Dates are kept as ISO strings — consistent with how other transforms handle
 * date fields (e.g. event dates in `toEventDetailProps`). Nullable fields are
 * coerced to `null` when absent rather than falling back to a default value,
 * which preserves the distinction between "not set" and "set to zero/empty".
 *
 * @param item - Raw API response item (Record<string, unknown>)
 * @returns Typed OwnerPromotionData for use in web components
 *
 * @example
 * ```ts
 * const apiResult = await ownerPromotionApi.getById({ id: 'promo-uuid' });
 * if (apiResult.ok) {
 *   const data = transformOwnerPromotion({ item: apiResult.data });
 * }
 * ```
 */
export function transformOwnerPromotion({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').OwnerPromotionData {
    return {
        id: String(item.id ?? ''),
        slug: String(item.slug ?? ''),
        ownerId: String(item.ownerId ?? ''),
        entityType: String(
            item.entityType ?? 'accommodation'
        ) as import('./types').OwnerPromotionData['entityType'],
        entityId: item.entityId == null ? null : String(item.entityId),
        title: String(item.title ?? ''),
        description: item.description == null ? null : String(item.description),
        discountType: String(
            item.discountType ?? 'percentage'
        ) as import('./types').OwnerPromotionDiscountType,
        discountValue: Number(item.discountValue ?? 0),
        minNights: item.minNights == null ? null : Number(item.minNights),
        validFrom: String(item.validFrom ?? ''),
        validUntil: item.validUntil == null ? null : String(item.validUntil),
        maxRedemptions: item.maxRedemptions == null ? null : Number(item.maxRedemptions),
        currentRedemptions: Number(item.currentRedemptions ?? 0),
        lifecycleState: String(item.lifecycleState ?? 'DRAFT'),
        touristAudience: String(
            item.touristAudience ?? 'plus'
        ) as import('./types').OwnerPromotionTouristAudience,
        vipPausedAt: item.vipPausedAt == null ? null : String(item.vipPausedAt),
        createdAt: String(item.createdAt ?? ''),
        updatedAt: String(item.updatedAt ?? '')
    };
}

/**
 * Transforms a paginated raw API response into a typed list of `OwnerPromotionData`.
 *
 * @param items - Array of raw API response items
 * @returns Array of typed OwnerPromotionData objects
 *
 * @example
 * ```ts
 * const apiResult = await ownerPromotionApi.list({ lifecycleState: 'ACTIVE' });
 * if (apiResult.ok) {
 *   const promotions = transformOwnerPromotionList({ items: apiResult.data.items });
 * }
 * ```
 */
export function transformOwnerPromotionList({
    items
}: {
    readonly items: ReadonlyArray<Record<string, unknown>>;
}): ReadonlyArray<import('./types').OwnerPromotionData> {
    return items.map((item) => transformOwnerPromotion({ item }));
}

// ---------------------------------------------------------------------------
// Editor own-content list transforms (HOS-374 Phase 2 2C-1)
// ---------------------------------------------------------------------------

/**
 * Transforms a raw `GET /protected/posts` item into `PostEditListItem`
 * (the card data for `/mi-cuenta/publicaciones`).
 *
 * `moderationState`/`visibility`/`lifecycleState` fall back to their most
 * conservative values (`PENDING`/`PRIVATE`/`DRAFT`) when missing from the raw
 * item — never to a value that would read as "safe to show publicly".
 *
 * @param item - Raw post object from `postEditApi.listOwn`
 * @returns Typed `PostEditListItem` for `EditableContentCard`
 *
 * @example
 * ```ts
 * const result = await postEditApi.listOwn({ cookieHeader });
 * if (result.ok) {
 *   const cards = transformPostEditCardList({ items: result.data.items });
 * }
 * ```
 */
export function transformPostEditCard({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').PostEditListItem {
    return {
        id: String(item.id ?? ''),
        slug: String(item.slug ?? ''),
        title: String(item.title ?? ''),
        moderationState: String(
            item.moderationState ?? 'PENDING'
        ) as import('./types').EditorContentModerationState,
        visibility: String(
            item.visibility ?? 'PRIVATE'
        ) as import('./types').EditorContentVisibility,
        lifecycleState: String(
            item.lifecycleState ?? 'DRAFT'
        ) as import('./types').EditorContentLifecycleState,
        updatedAt: String(item.updatedAt ?? item.createdAt ?? '')
    };
}

/**
 * Transforms a paginated raw `GET /protected/posts` response into a typed
 * list of `PostEditListItem`.
 *
 * @param items - Array of raw API response items
 * @returns Array of typed PostEditListItem objects
 */
export function transformPostEditCardList({
    items
}: {
    readonly items: ReadonlyArray<Record<string, unknown>>;
}): ReadonlyArray<import('./types').PostEditListItem> {
    return items.map((item) => transformPostEditCard({ item }));
}

/**
 * Transforms a raw `GET /protected/events` item into `EventEditListItem`
 * (the card data for `/mi-cuenta/eventos`). Mirrors
 * {@link transformPostEditCard} field for field, except `name` replaces
 * `title` (the event schema's own field name).
 *
 * @param item - Raw event object from `eventEditApi.listOwn`
 * @returns Typed `EventEditListItem` for `EditableContentCard`
 *
 * @example
 * ```ts
 * const result = await eventEditApi.listOwn({ cookieHeader });
 * if (result.ok) {
 *   const cards = transformEventEditCardList({ items: result.data.items });
 * }
 * ```
 */
export function transformEventEditCard({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').EventEditListItem {
    const date = item.date as { start?: string; end?: string; precision?: string } | undefined;
    const location = item.location as { cityDestination?: { name?: string } } | null | undefined;
    return {
        startDate: String(date?.start ?? ''),
        endDate: String(date?.end ?? ''),
        datePrecision: date?.precision === 'MONTH' ? 'MONTH' : 'EXACT',
        cityName: location?.cityDestination?.name ?? '',
        id: String(item.id ?? ''),
        slug: String(item.slug ?? ''),
        name: String(item.name ?? ''),
        moderationState: String(
            item.moderationState ?? 'PENDING'
        ) as import('./types').EditorContentModerationState,
        visibility: String(
            item.visibility ?? 'PRIVATE'
        ) as import('./types').EditorContentVisibility,
        lifecycleState: String(
            item.lifecycleState ?? 'DRAFT'
        ) as import('./types').EditorContentLifecycleState,
        updatedAt: String(item.updatedAt ?? item.createdAt ?? '')
    };
}

/**
 * Transforms a paginated raw `GET /protected/events` response into a typed
 * list of `EventEditListItem`.
 *
 * @param items - Array of raw API response items
 * @returns Array of typed EventEditListItem objects
 */
export function transformEventEditCardList({
    items
}: {
    readonly items: ReadonlyArray<Record<string, unknown>>;
}): ReadonlyArray<import('./types').EventEditListItem> {
    return items.map((item) => transformEventEditCard({ item }));
}

// ---------------------------------------------------------------------------
// Editor own-content detail transforms (HOS-374 Phase 2 2C-2)
// ---------------------------------------------------------------------------

/**
 * Transforms a raw `GET /protected/posts/:id` payload into `PostEditDetail`
 * (the editor's initial data at `/mi-cuenta/publicaciones/[id]/editar`).
 *
 * Two deliberate asymmetries with {@link transformPostEditCard}:
 *  - The three state columns fall back to their most CONSERVATIVE values
 *    (`PENDING`/`PRIVATE`/`DRAFT`), same as the card — never to a value that
 *    would read as "already live", which here would also unlock the wrong
 *    edit-lock branch.
 *  - `readingTimeMinutes` and `relatedDestinationId` fall back to `null`, NOT
 *    to `0`/`''`. Those two are the form's "cleared" values, and a `0` reading
 *    time would ship in the very first PATCH as a real (invalid) edit the
 *    author never made.
 *
 * @param item - Raw post object from `postEditApi.getById`
 * @returns Typed `PostEditDetail` for the `PostEditor` island
 *
 * @example
 * ```ts
 * const result = await postEditApi.getById({ id, cookieHeader });
 * if (result.ok) {
 *   const post = transformPostEditDetail({ item: result.data });
 * }
 * ```
 */
export function transformPostEditDetail({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').PostEditDetail {
    return {
        id: String(item.id ?? ''),
        slug: String(item.slug ?? ''),
        title: String(item.title ?? ''),
        summary: String(item.summary ?? ''),
        content: String(item.content ?? ''),
        category: String(item.category ?? ''),
        readingTimeMinutes:
            typeof item.readingTimeMinutes === 'number' ? item.readingTimeMinutes : null,
        relatedDestinationId:
            typeof item.relatedDestinationId === 'string' ? item.relatedDestinationId : null,
        moderationState: String(
            item.moderationState ?? 'PENDING'
        ) as import('./types').EditorContentModerationState,
        visibility: String(
            item.visibility ?? 'PRIVATE'
        ) as import('./types').EditorContentVisibility,
        lifecycleState: String(
            item.lifecycleState ?? 'DRAFT'
        ) as import('./types').EditorContentLifecycleState
    };
}

/**
 * Transforms a raw `GET /protected/events/:id` payload into `EventEditDetail`
 * (the editor's initial data at `/mi-cuenta/eventos/[id]/editar`).
 *
 * The `date` sub-object is flattened here rather than in the component: the API
 * carries `{ start, end, precision }` while the form holds three independent
 * scalars, and `precision` decides whether the schedule fields are editable at
 * all (HOS-280 — see `ScheduleSection`).
 *
 * `datePrecision` falls back to `'EXACT'`, matching the schema's own default
 * for every event that predates the column.
 *
 * @param item - Raw event object from `eventEditApi.getById`
 * @returns Typed `EventEditDetail` for the `EventEditor` island
 */
export function transformEventEditDetail({
    item
}: {
    readonly item: Record<string, unknown>;
}): import('./types').EventEditDetail {
    const date = (item.date ?? {}) as Record<string, unknown>;
    const organizer = (item.organizer ?? null) as Record<string, unknown> | null;
    const location = (item.location ?? null) as Record<string, unknown> | null;

    const isoOrNull = (value: unknown): string | null => {
        if (typeof value === 'string') return value;
        if (value instanceof Date) return value.toISOString();
        return null;
    };

    return {
        id: String(item.id ?? ''),
        slug: String(item.slug ?? ''),
        name: String(item.name ?? ''),
        description: String(item.description ?? ''),
        category: String(item.category ?? ''),
        startDate: isoOrNull(date.start),
        endDate: isoOrNull(date.end),
        datePrecision: date.precision === 'MONTH' ? 'MONTH' : 'EXACT',
        organizerName: typeof organizer?.name === 'string' ? organizer.name : null,
        locationName: typeof location?.name === 'string' ? location.name : null,
        moderationState: String(
            item.moderationState ?? 'PENDING'
        ) as import('./types').EditorContentModerationState,
        visibility: String(
            item.visibility ?? 'PRIVATE'
        ) as import('./types').EditorContentVisibility,
        lifecycleState: String(
            item.lifecycleState ?? 'DRAFT'
        ) as import('./types').EditorContentLifecycleState
    };
}

// ---------------------------------------------------------------------------
// Venue transforms (SPEC-239)
// ---------------------------------------------------------------------------

/**
 * Maps the schema's ISO day abbreviations (`mon`–`sun`) to the lower-cased
 * English day keys (`monday`–`sunday`) consumed by the web opening-hours
 * helpers and components.
 */
const OPENING_HOURS_DAY_KEY: Readonly<Record<string, string>> = {
    mon: 'monday',
    tue: 'tuesday',
    wed: 'wednesday',
    thu: 'thursday',
    fri: 'friday',
    sat: 'saturday',
    sun: 'sunday'
} as const;

/**
 * Normalize a raw `openingHours` value from the API into a typed map.
 *
 * The API shape (from `OpeningHoursSchema`) is
 * `{ timezone, days: { mon: { closed, shifts: [{ open, close }] }, … } }`.
 * This reads the nested `days` map, translates the ISO day abbreviations to the
 * lower-cased English keys the web layer uses, and preserves every shift so a
 * day with a split schedule (e.g. midday + night service) renders both windows.
 *
 * Returns `null` when absent or in an unexpected shape.
 */
export function normalizeOpeningHours(raw: unknown): Record<string, VenueOpeningHoursEntry> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const days = (raw as Record<string, unknown>).days;
    if (!days || typeof days !== 'object' || Array.isArray(days)) return null;

    const result: Record<string, VenueOpeningHoursEntry> = {};
    for (const [abbr, value] of Object.entries(days as Record<string, unknown>)) {
        const dayKey = OPENING_HOURS_DAY_KEY[abbr];
        if (!dayKey || !value || typeof value !== 'object' || Array.isArray(value)) continue;
        const day = value as Record<string, unknown>;

        const rawShifts = Array.isArray(day.shifts) ? day.shifts : [];
        const shifts = rawShifts.flatMap((entry) => {
            if (!entry || typeof entry !== 'object') return [];
            const shift = entry as Record<string, unknown>;
            const open = typeof shift.open === 'string' ? shift.open : null;
            const close = typeof shift.close === 'string' ? shift.close : null;
            return open && close ? [{ open, close }] : [];
        });

        const closed = Boolean(day.closed);
        result[dayKey] = { isOpen: !closed && shifts.length > 0, shifts };
    }
    return Object.keys(result).length > 0 ? result : null;
}

/**
 * Normalize a raw `socialNetworks` value from the API.
 * Returns `null` when absent or empty.
 *
 * NOTE (HOS-1076): `whatsapp` is deliberately NOT read here, even though a raw
 * payload could carry one (belt and braces — see `VenueSocialNetworks`).
 * Venue's `socialNetworks` shape (`SocialNetworkSchema`) has never had a
 * `whatsapp` field, so this key must never be forwarded to the render layer.
 */
function normalizeSocialNetworks(raw: unknown): VenueSocialNetworks | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    return {
        facebook: obj.facebook ? String(obj.facebook) : null,
        instagram: obj.instagram ? String(obj.instagram) : null,
        twitter: obj.twitter ? String(obj.twitter) : null,
        youtube: obj.youtube ? String(obj.youtube) : null,
        tiktok: obj.tiktok ? String(obj.tiktok) : null,
        website: obj.website ? String(obj.website) : null
    };
}

/**
 * Transforms a raw API venue item to VenueCardData props.
 *
 * Maps the `VenuePublic` fields from the public list/detail API response
 * to the clean `VenueCardData` interface consumed by card components.
 * Components MUST NOT read raw API data directly.
 *
 * @param item - Raw venue object from the API
 * @param locale - Active locale for i18n field resolution
 * @returns Typed VenueCardData for the card component
 */
export function toVenueCardProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): VenueCardData {
    const { featuredImage } = processEntityImages({
        item,
        entity: 'venue',
        id: String(item.id || ''),
        extract: true,
        fallback: '/assets/images/placeholder-venue.svg'
    });

    // Resolve destination name from API join (destinationId is the FK)
    const destinationObj = item.destination as
        | { name?: unknown; nameI18n?: unknown; slug?: unknown }
        | undefined;
    // HOS-2579: the header links the location line to the destination page.
    const destinationSlug =
        typeof destinationObj?.slug === 'string' && destinationObj.slug.trim() !== ''
            ? destinationObj.slug
            : null;
    const destinationName = destinationObj
        ? resolveI18nText(
              (destinationObj.nameI18n as I18nTextLike | string) ?? destinationObj.name ?? '',
              locale
          )
        : '';

    return {
        id: String(item.id || ''),
        slug: String(item.slug || ''),
        // Fall back to the legacy flat `name` when the i18n map resolves empty.
        // Some venue rows carry an empty `nameI18n` ({es:'',en:'',pt:''})
        // while `name` holds the real value; without this guard the card and
        // detail headings render empty (a11y empty-heading violation, SPEC-308).
        // HOS-802: this used to be an inline `||` guard duplicated at every
        // other i18n call site — now centralized in
        // `resolveI18nTextWithLegacyFallback`.
        name: resolveI18nTextWithLegacyFallback({
            i18n: item.nameI18n as I18nTextLike | string | undefined,
            legacy: item.name,
            locale
        }),
        type: String(item.type || ''),
        summary: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary ?? item.description,
            locale
        }),
        featuredImage,
        destinationId: String(item.destinationId || ''),
        destinationName,
        destinationSlug,
        priceRange: item.priceRange == null ? null : String(item.priceRange),
        averageRating: Number(item.averageRating ?? 0),
        reviewsCount: Number(item.reviewsCount ?? 0),
        isFeatured: Boolean(item.isFeatured),
        // HOS-3048: the owner's HAS_VERIFICATION_BADGE gate is already applied server-side.
        isVerified: Boolean(item.isVerified),
        promoBadge: VenuePromoBadgeSchema.safeParse(item.promoBadge).data,
        openingHours: normalizeOpeningHours(item.openingHours),
        createdAt: item.createdAt ? String(item.createdAt) : null,
        // SPEC-098: pass through favorite/bookmark enrichment when present.
        // These fields are populated by the listing page after a bulk-check API
        // call. They are intentionally absent on unenriched responses so
        // FavoriteButton can fall back to its own single-check on mount.
        isFavorited: item.isFavorited === undefined ? undefined : Boolean(item.isFavorited),
        favoriteBookmarkId: (() => {
            if (item.favoriteBookmarkId === undefined) return undefined;
            return item.favoriteBookmarkId === null ? null : String(item.favoriteBookmarkId);
        })(),
        bookmarkCount: item.bookmarkCount === undefined ? undefined : Number(item.bookmarkCount)
    };
}

/**
 * Maps the catalog-joined `amenities` array a venue/experience detail payload carries
 * into the item shape `AmenitiesGrid.astro` renders (HOS-1072).
 *
 * Two deliberate coercions, both matching what the accommodation transform
 * already does with the same catalog:
 *
 * - `name` receives the **slug**, because the grid uses it as the i18n key
 *   (`accommodations.amenityNames.<slug>`). SPEC-266 dropped the catalog's
 *   `name` column, so a slug is the only identifier there is.
 * - The relation attributes (`isOptional`, `additionalCost`, `scope`,
 *   `availability`) are read straight through since HOS-2061 gave the
 *   venue/experience junctions the accommodation columns, so the grid shows
 *   the same badges in all three verticals. `displayWeight` stays the inert
 *   `50`: the junction has no per-listing weight.
 *
 * Server order is PRESERVED — the API already sorts by the catalog's
 * `displayWeight` — so the flat `50` here re-sorts nothing.
 *
 * @param raw - The payload's `amenities` value, of unknown shape.
 * @returns Grid-ready amenity items; empty when absent or malformed.
 */
function mapListingAmenities(raw: unknown): readonly DetailAmenity[] {
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Record<string, unknown>>)
        .map((item) => ({
            amenityId: String(item.amenityId ?? ''),
            name: String(item.slug ?? ''),
            icon: item.icon == null ? null : String(item.icon),
            isOptional: item.isOptional === true,
            additionalCost: typeof item.additionalCost === 'number' ? item.additionalCost : null,
            displayWeight: 50,
            scope: toAmenityScope(item.scope),
            availability: toAmenityAvailability(item.availability)
        }))
        .filter((item) => item.name.length > 0);
}

/**
 * Maps the catalog-joined `features` array a venue/experience detail payload carries
 * into the item shape `FeaturesGrid.astro` renders (HOS-1072).
 *
 * Unlike the amenity twin, `hostReWriteName` and `comments` are REAL here: the
 * venue/experience feature junction tables carry both columns and the owner writes
 * them, so they are read straight through. `name` holds the slug for the same
 * i18n reason as above.
 *
 * @param raw - The payload's `features` value, of unknown shape.
 * @returns Grid-ready feature items; empty when absent or malformed.
 */
function mapListingFeatures(raw: unknown): readonly DetailFeature[] {
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Record<string, unknown>>)
        .map((item) => ({
            featureId: String(item.featureId ?? ''),
            name: String(item.slug ?? ''),
            icon: item.icon == null ? null : String(item.icon),
            hostReWriteName: item.hostReWriteName == null ? null : String(item.hostReWriteName),
            comments: item.comments == null ? null : String(item.comments),
            displayWeight: 50
        }))
        .filter((item) => item.name.length > 0);
}

/**
 * Coerces a raw `nameI18n`/`descriptionI18n` value into an {@link I18nTextLike}
 * or `null`, defensively.
 *
 * `null` covers both "never translated" and "withheld server-side for a plan
 * that does not grant `multilingual_venue_menu`" (HOS-1043) — the same
 * single-value collapse {@link VenueMenuItem.photoUrl}'s own doc
 * describes for the photo gate, and for the same reason: the API decides, the
 * renderer draws what it is given.
 *
 * @param raw - The raw field value, of unknown shape.
 * @returns An {@link I18nTextLike} object, or `null`.
 */
function coerceI18nTextLike(raw: unknown): I18nTextLike | null {
    if (!raw || typeof raw !== 'object') return null;
    const record = raw as Record<string, unknown>;
    const result: { es?: string; en?: string; pt?: string } = {};
    for (const locale of ['es', 'en', 'pt'] as const) {
        if (typeof record[locale] === 'string') {
            result[locale] = record[locale] as string;
        }
    }
    return Object.keys(result).length > 0 ? result : null;
}

/**
 * Maps the raw `menuSections` array a venue detail payload carries
 * (HOS-895 PR2, per-dish photos added by HOS-1045, translations added by
 * HOS-1043) into the shape `VenueMenu.astro` renders.
 *
 * Withheld entirely (not `undefined` vs `[]` distinguished further) when the
 * API's live entitlement check returns nothing — the same treatment the
 * amenities/features mappers give an absent join.
 *
 * `nameI18n`/`descriptionI18n` are carried through RAW (not pre-resolved to
 * the page locale, unlike the FAQ transform's `resolveFaqField`): the carta
 * renders its own language switcher independent of the page's URL locale
 * (HOS-1043), so the renderer needs every translated leg the API sent, not
 * just the one matching the current page.
 *
 * @param raw - The payload's `menuSections` value, of unknown shape.
 * @returns Renderer-ready sections; empty when absent or malformed.
 */
function mapVenueMenuSections(raw: unknown): readonly VenueMenuSection[] {
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Record<string, unknown>>)
        .map((section) => ({
            id: String(section.id ?? ''),
            name: String(section.name ?? ''),
            description: section.description == null ? null : String(section.description),
            nameI18n: coerceI18nTextLike(section.nameI18n),
            descriptionI18n: coerceI18nTextLike(section.descriptionI18n),
            items: Array.isArray(section.items)
                ? (section.items as Array<Record<string, unknown>>).map((item) => ({
                      id: String(item.id ?? ''),
                      name: String(item.name ?? ''),
                      description: item.description == null ? null : String(item.description),
                      nameI18n: coerceI18nTextLike(item.nameI18n),
                      descriptionI18n: coerceI18nTextLike(item.descriptionI18n),
                      priceCents:
                          typeof item.priceCents === 'number'
                              ? item.priceCents
                              : item.priceCents == null
                                ? null
                                : Number(item.priceCents),
                      isAvailable: item.isAvailable !== false,
                      // HOS-1045. Already withheld server-side for an owner
                      // whose plan does not grant `menu_item_photos`, so a
                      // present value here is one the API decided to publish.
                      photoUrl: item.photoUrl == null ? null : String(item.photoUrl),
                      photoAlt: item.photoAlt == null ? null : String(item.photoAlt)
                  }))
                : []
        }))
        .filter((section) => section.name.length > 0);
}

/**
 * Maps the payload's `dailySpecials` into renderer-ready specials (HOS-1041).
 *
 * Defensive in the same way `mapVenueMenuSections` is: every field is
 * coerced, and an untitled row is dropped rather than rendered as a blank line
 * on the public page.
 *
 * `validFrom`/`validUntil` are NOT carried through, and their absence is the
 * point. What arrives here has already been filtered by the API to the specials
 * valid today; re-deriving that in the browser would evaluate the same window
 * in the visitor's timezone and could disagree with the server about which day
 * it is.
 *
 * @param raw - The payload's `dailySpecials` value, of unknown shape.
 * @returns Renderer-ready specials; empty when absent or malformed.
 */
function mapVenueDailySpecials(raw: unknown): readonly VenueDailySpecial[] {
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Record<string, unknown>>)
        .map((special) => ({
            id: String(special.id ?? ''),
            title: String(special.title ?? ''),
            description: special.description == null ? null : String(special.description),
            priceCents:
                typeof special.priceCents === 'number'
                    ? special.priceCents
                    : special.priceCents == null
                      ? null
                      : Number(special.priceCents)
        }))
        .filter((special) => special.title.length > 0);
}

/**
 * Maps the raw `venueEvents` array a venue detail payload carries
 * (HOS-1042) into the shape `VenueEvents.astro` renders.
 *
 * Withheld entirely (not `undefined` vs `[]` distinguished further) when the
 * API's live entitlement check returns nothing, or drops an entry with no
 * `title` — the same treatment `mapVenueMenuSections` gives a malformed
 * row. `date`/`weekday` are passed through as-is (already mutually exclusive
 * per `recurrence` on the server), never re-derived here.
 *
 * @param raw - The payload's `venueEvents` value, of unknown shape.
 * @returns Renderer-ready agenda entries; empty when absent or malformed.
 */
function mapVenueEvents(raw: unknown): readonly VenueEvent[] {
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Record<string, unknown>>)
        .map((event) => ({
            id: String(event.id ?? ''),
            title: String(event.title ?? ''),
            description: event.description == null ? null : String(event.description),
            recurrence: event.recurrence === 'weekly' ? ('weekly' as const) : ('once' as const),
            date: event.date == null ? null : String(event.date),
            weekday: typeof event.weekday === 'number' ? event.weekday : null,
            startTime: String(event.startTime ?? ''),
            endTime: event.endTime == null ? null : String(event.endTime),
            ticketUrl: typeof event.ticketUrl === 'string' ? event.ticketUrl : null,
            isFeatured: event.isFeatured === true,
            suspendedForDate:
                typeof event.suspendedForDate === 'string' ? event.suspendedForDate : null
        }))
        .filter((event) => event.id.length > 0 && event.title.length > 0);
}

/**
 * Reads the public `location` of a venue payload (HOS-2189).
 *
 * @param raw - The payload's `location`, of unknown shape.
 * @returns The address, or `null` when absent or when it carries no street, so
 * the page never paints a block with nothing to say.
 */
function toVenueDetailLocation(raw: unknown): VenueDetailLocation | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const coordinates =
        obj.coordinates && typeof obj.coordinates === 'object'
            ? (obj.coordinates as Record<string, unknown>)
            : {};
    const read = (source: Record<string, unknown>, key: string): string =>
        typeof source[key] === 'string' ? (source[key] as string).trim() : '';
    const street = read(obj, 'street');
    if (street === '') return null;

    return {
        street,
        number: read(obj, 'number'),
        floor: read(obj, 'floor'),
        apartment: read(obj, 'apartment'),
        lat: read(coordinates, 'lat'),
        long: read(coordinates, 'long')
    };
}

/**
 * Reads the public WhatsApp block of a venue or an experience (HOS-2256,
 * HOS-2709). Fail-closed: anything that is not an object with a documented mode
 * is "no button". The number is NEVER read, even from a historic `PUBLIC` block
 * served by an old cached payload: that block only says "there is a button", so
 * a stale payload can never put a number in the HTML.
 */
function parseVenueWhatsapp(raw: unknown): VenueWhatsappState | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    if (obj.mode === 'LOGGED_IN_ONLY') return { mode: 'LOGGED_IN_ONLY' };
    // A historic `PUBLIC` block (a stale cached payload) still means "a button
    // exists", but its number is dropped here and never reaches a prop.
    if (obj.mode === 'PUBLIC' && typeof obj.number === 'string' && obj.number.trim()) {
        return { mode: 'LOGGED_IN_ONLY' };
    }
    return null;
}

/**
 * Reads the reservation kinds a venue offers (HOS-2275). Fail-closed: only the two
 * known kinds survive, in catalog order, and anything else is "no kinds".
 */
function parseReservationKinds(raw: unknown): readonly ('TABLE' | 'VIP')[] {
    if (!Array.isArray(raw)) return [];
    return (['TABLE', 'VIP'] as const).filter((kind) => raw.includes(kind));
}

/**
 * Transforms a raw API venue item to VenueDetailData props.
 *
 * Used on the venue detail page where the full `VenuePublic` shape
 * (including FAQs, social networks, SEO, and owner data) is available.
 *
 * @param item - Raw venue object from the detail API endpoint
 * @param locale - Active locale for i18n field resolution
 * @returns Typed VenueDetailData for the detail page components
 */
export function toVenueDetailPageProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): VenueDetailData {
    const cardProps = toVenueCardProps({ item, locale });

    const seoObj = item.seo as Record<string, unknown> | undefined;
    const ownerObj = item.owner as Record<string, unknown> | undefined;

    const faqs: VenueDetailData['faqs'] = mapDetailFaqs(item.faqs, locale);

    return {
        ...cardProps,
        location: toVenueDetailLocation(item.location),
        description: resolveI18nText(
            (item.descriptionI18n as I18nTextLike | string) ?? item.description ?? '',
            locale
        ),
        richDescription: item.richDescription == null ? null : String(item.richDescription),
        contactInfo: normalizeVenueContactInfo(item.contactInfo),
        whatsapp: parseVenueWhatsapp(item.whatsapp),
        menuUrl: item.menuUrl == null ? null : String(item.menuUrl),
        // HOS-895 PR2: both already withheld server-side (null / absent) for a
        // listing whose owner does not currently hold
        // `manage_venue_menu` — see VenuePublicSchema's field docs.
        menuFileUrl: item.menuFileUrl == null ? null : String(item.menuFileUrl),
        menuFileKind:
            item.menuFileKind === 'image' || item.menuFileKind === 'pdf' ? item.menuFileKind : null,
        menuSections: mapVenueMenuSections(item.menuSections),
        // HOS-1041: already filtered to TODAY and already entitlement-gated by
        // the API — see VenuePublicSchema's field docs. Nothing here
        // re-applies either.
        dailySpecials: mapVenueDailySpecials(item.dailySpecials),
        venueEvents: mapVenueEvents(item.venueEvents),
        // HOS-2258: already withheld by the API's trait projection for a plan
        // without `can_embed_video`; only approved entries are kept here.
        videos: normalizeListingVideos({
            raw: (item.media as { videos?: unknown } | null)?.videos
        }),
        nightInfo: toVenueNightInfo({ item, locale }),
        policies: parseListingPolicyValues({ raw: item.policies }),
        rating: parsePublicDimensionRatings(item.rating),
        reviewDimensions: parseReviewDimensionIds(item.reviewDimensions),
        reservationsEnabled: item.reservationsEnabled === true,
        // HOS-2266: fail-closed. Only the API's `true` mounts the «Seguir»/«Avisame» islands.
        notificationsEnabled: item.notificationsEnabled === true,
        reservationKinds: parseReservationKinds(item.reservationKinds),
        // HOS-2277 / HOS-2278: fail-closed, like the kinds above.
        groupReservationsEnabled: item.groupReservationsEnabled === true,
        birthdayBenefit: parseBirthdayBenefit({ raw: item.birthdayBenefit, locale }),
        socialNetworks: normalizeSocialNetworks(item.socialNetworks),
        seo: seoObj
            ? {
                  title: seoObj.title == null ? null : String(seoObj.title),
                  description: seoObj.description == null ? null : String(seoObj.description)
              }
            : null,
        tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
        faqs,
        amenities: mapListingAmenities(item.amenities),
        features: mapListingFeatures(item.features),
        owner: ownerObj
            ? {
                  id: String(ownerObj.id || ''),
                  name: ownerObj.name == null ? null : String(ownerObj.name),
                  image: ownerObj.image == null ? null : String(ownerObj.image),
                  createdAt: ownerObj.createdAt == null ? null : String(ownerObj.createdAt)
              }
            : null
    };
}

// ---------------------------------------------------------------------------
// Experience transforms (SPEC-240)
// ---------------------------------------------------------------------------

/**
 * Normalize a raw `socialNetworks` value for experience listings.
 * Returns null when absent or empty.
 */
function normalizeExperienceSocialNetworks(raw: unknown): ExperienceSocialNetworks | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    return {
        facebook: obj.facebook ? String(obj.facebook) : null,
        instagram: obj.instagram ? String(obj.instagram) : null,
        twitter: obj.twitter ? String(obj.twitter) : null,
        youtube: obj.youtube ? String(obj.youtube) : null,
        whatsapp: obj.whatsapp ? String(obj.whatsapp) : null,
        tiktok: obj.tiktok ? String(obj.tiktok) : null,
        website: obj.website ? String(obj.website) : null
    };
}

/**
 * Normalize the contact info an experience listing publishes.
 *
 * NO LONGER DORMANT (HOS-815). The public route now exposes a NARROWED
 * `contactInfo` — `workEmail`, `workPhone`, `mobilePhone`, `website` — because
 * the listing form blocks publication without a phone or an email and then the
 * page showed neither, leaving the traveller with no way to reach the provider.
 *
 * `whatsapp` is NOT read (HOS-363): the public payload never carries it — the
 * number is gated by the VIEWER's plan on a separate protected endpoint
 * (HOS-19) and this response is shared-cached — so mapping it only kept a CTA
 * alive that could never render.
 *
 * Returns `null` when no publishable channel is present, so the caller renders
 * nothing rather than an empty contact card.
 */
function normalizeExperienceContactInfo(raw: unknown): ExperienceContactInfo | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const read = (key: string): string | null => {
        const value = obj[key];
        if (typeof value !== 'string') return null;
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : null;
    };

    const contact: ExperienceContactInfo = {
        workEmail: read('workEmail'),
        workPhone: read('workPhone'),
        mobilePhone: read('mobilePhone'),
        website: read('website')
    };

    const hasAny = Object.values(contact).some((value) => value !== null);
    return hasAny ? contact : null;
}

/**
 * Normalize the contact info a venue publishes (HOS-2042).
 *
 * Mirrors {@link normalizeExperienceContactInfo}: only `workEmail`,
 * `workPhone` (the landline), `mobilePhone` and `website` are read; anything
 * else the payload might carry is ignored. Returns `null` when no publishable
 * channel is present, so the caller renders nothing.
 */
function normalizeVenueContactInfo(raw: unknown): VenueContactInfo | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const read = (key: string): string | null => {
        const value = obj[key];
        if (typeof value !== 'string') return null;
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : null;
    };

    const contact: VenueContactInfo = {
        workEmail: read('workEmail'),
        workPhone: read('workPhone'),
        mobilePhone: read('mobilePhone'),
        website: read('website')
    };

    return Object.values(contact).some((value) => value !== null) ? contact : null;
}

/**
 * Transforms a raw API experience item to ExperienceCardData props.
 *
 * @param item - Raw experience object from the API
 * @param locale - Active locale for i18n field resolution
 * @returns Typed ExperienceCardData for the card component
 */
export function toExperienceCardProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): ExperienceCardData {
    const { featuredImage } = processEntityImages({
        item,
        entity: 'experience',
        id: String(item.id || ''),
        extract: true,
        fallback: '/assets/images/placeholder-experience.svg'
    });

    const destinationObj = item.destination as
        | { name?: unknown; nameI18n?: unknown; slug?: unknown }
        | undefined;
    // HOS-2579: the header links the location line to the destination page.
    const destinationSlug =
        typeof destinationObj?.slug === 'string' && destinationObj.slug.trim() !== ''
            ? destinationObj.slug
            : null;
    const destinationName = destinationObj
        ? resolveI18nText(
              (destinationObj.nameI18n as I18nTextLike | string) ?? destinationObj.name ?? '',
              locale
          )
        : '';

    return {
        id: String(item.id || ''),
        slug: String(item.slug || ''),
        name: resolveI18nTextWithLegacyFallback({
            i18n: item.nameI18n as I18nTextLike | string | undefined,
            legacy: item.name,
            locale
        }),
        type: String(item.type || ''),
        summary: resolveI18nTextWithLegacyFallback({
            i18n: item.summaryI18n as I18nTextLike | string | undefined,
            legacy: item.summary ?? item.description,
            locale
        }),
        featuredImage,
        destinationId: String(item.destinationId || ''),
        destinationName,
        destinationSlug,
        // HOS-1943: a price "a consultar" is null. Keep it null instead of
        // inventing a 0 that reads as "$0" downstream.
        priceFrom: item.priceFrom == null ? null : Number(item.priceFrom),
        // H-156: pass a missing unit through as null instead of inventing
        // `'per_day'`. `priceUnit` is nullable now, and null means "this
        // experience has no price, so it has no billing unit" — substituting a
        // real unit would make the card assert a charging model the owner never
        // chose. `ExperiencePriceTag` renders "a consultar" in that case and
        // never reads the unit.
        priceUnit: item.priceUnit == null ? null : String(item.priceUnit),
        isPriceOnRequest: Boolean(item.isPriceOnRequest),
        averageRating: Number(item.averageRating ?? 0),
        reviewsCount: Number(item.reviewsCount ?? 0),
        isFeatured: Boolean(item.isFeatured),
        // HOS-2705: presence-only promotion marker, like the venue's.
        promoBadge: ExperiencePromoBadgeSchema.safeParse(item.promoBadge).data,
        // HOS-3048: the owner's HAS_VERIFICATION_BADGE gate is already applied server-side.
        isVerified: Boolean(item.isVerified),
        // Experience reuses the venue structured-hours normalizer (shared
        // OpeningHoursSchema source); see normalizeOpeningHours (Bug B8 fix).
        openingHours: normalizeOpeningHours(item.openingHours),
        createdAt: item.createdAt ? String(item.createdAt) : null,
        // SPEC-098: pass through favorite/bookmark enrichment when present.
        // These fields are populated by the listing page after a bulk-check API
        // call. They are intentionally absent on unenriched responses so
        // FavoriteButton can fall back to its own single-check on mount.
        isFavorited: item.isFavorited === undefined ? undefined : Boolean(item.isFavorited),
        favoriteBookmarkId: (() => {
            if (item.favoriteBookmarkId === undefined) return undefined;
            return item.favoriteBookmarkId === null ? null : String(item.favoriteBookmarkId);
        })(),
        bookmarkCount: item.bookmarkCount === undefined ? undefined : Number(item.bookmarkCount)
    };
}

/**
 * Collapses a raw `meetingPoint` value to `string | null` (HOS-1048).
 *
 * Three inputs mean "the owner has not said where to meet" and they must all
 * arrive at the view as ONE value: the key absent, the column `null`, and a
 * string that is empty or only whitespace. Leaving the last one as `''` would
 * make the section render its heading over nothing, because `''` is a string
 * and the view's guard is a presence check.
 *
 * @param raw - The value as it came off the public payload.
 * @returns The trimmed meeting point, or `null` when there is nothing to show.
 */
function normalizeMeetingPoint(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
}

/**
 * Collapses a raw `text[]` checklist to a clean array of items (HOS-1046).
 *
 * Four inputs mean "nothing declared" and must all arrive at the view as `[]`:
 * the key absent, the column null, a non-array value, and an array whose entries
 * are all blank. Non-string entries are DROPPED rather than coerced — `String(x)`
 * would publish a stray `null` as the literal bullet "null" on the ficha.
 *
 * @param raw - The value as it came off the public payload.
 * @returns The trimmed, non-empty items, in order.
 */
function normalizeChecklist(raw: unknown): readonly string[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
}

/**
 * Transforms a raw API experience item to ExperienceDetailData props.
 *
 * Used on the experience detail page where the full public schema shape
 * (including FAQs, social networks, contact info, SEO, and owner data) is available.
 *
 * @param item - Raw experience object from the detail API endpoint
 * @param locale - Active locale for i18n field resolution
 * @returns Typed ExperienceDetailData for the detail page components
 */
export function toExperienceDetailPageProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): ExperienceDetailData {
    const cardProps = toExperienceCardProps({ item, locale });

    const seoObj = item.seo as Record<string, unknown> | undefined;
    const ownerObj = item.owner as Record<string, unknown> | undefined;

    const faqs: ExperienceDetailData['faqs'] = mapDetailFaqs(item.faqs, locale);

    return {
        ...cardProps,
        description: resolveI18nText(
            (item.descriptionI18n as I18nTextLike | string) ?? item.description ?? '',
            locale
        ),
        richDescription: item.richDescription == null ? null : String(item.richDescription),
        rating: parsePublicDimensionRatings(item.rating),
        reviewDimensions: parseReviewDimensionIds(item.reviewDimensions),
        contactInfo: normalizeExperienceContactInfo(item.contactInfo),
        whatsapp: parseVenueWhatsapp(item.whatsapp),
        socialNetworks: normalizeExperienceSocialNetworks(item.socialNetworks),
        // HOS-1048. A blank/whitespace string collapses to `null` so the view
        // has ONE "nothing to show" value to test: a listing whose meeting point
        // is an empty string must not render a heading over nothing.
        meetingPoint: normalizeMeetingPoint(item.meetingPoint),
        // HOS-806. Same parser as venue: no street means no address.
        location: toVenueDetailLocation(item.location),
        // `typeof === 'number'`, NOT `Number(x) || null`: a coordinate of 0 is a
        // real place (the Gulf of Guinea) and the falsy check would erase it.
        meetingPointLat: typeof item.meetingPointLat === 'number' ? item.meetingPointLat : null,
        meetingPointLong: typeof item.meetingPointLong === 'number' ? item.meetingPointLong : null,
        // HOS-1049. Reuses `normalizeChecklist` — same shape, same blank-item
        // problem as `whatToBring`. A withheld payload simply carries no key,
        // which lands on the same `[]` as "the provider wrote none": the view
        // has no reason to tell those apart, and the FLAG below is what decides
        // whether the map is drawn.
        meetingPointDirections: normalizeChecklist(item.meetingPointDirections),
        // Strictly `=== true`. Absent means the
        // payload never resolved the entitlement (a list card, a legacy
        // response), and only an explicit true may turn the paid map on — the
        // one direction where guessing gives the product away.
        meetingPointDirectionsEnabled: item.meetingPointDirectionsEnabled === true,
        // HOS-898. `typeof === 'number'`, NOT `Number(x) || null`: the falsy
        // check is wrong here for the same reason as on the coordinates, and a
        // legacy row simply carries no key at all.
        durationMinutes: typeof item.durationMinutes === 'number' ? item.durationMinutes : null,
        // HOS-1040. Both bounds or nothing: half a season says nothing.
        season:
            typeof item.seasonStart === 'string' && typeof item.seasonEnd === 'string'
                ? { start: item.seasonStart, end: item.seasonEnd }
                : null,
        // HOS-1046. Blank items are dropped so the view never renders an empty
        // bullet, and a missing column reads as `[]` rather than `undefined`.
        whatToBring: normalizeChecklist(item.whatToBring),
        requirements: normalizeChecklist(item.requirements),
        // HOS-2060: the cancellation text (HOS-1047) and private groups
        // (HOS-1056) are `policies.cancellation` / `policies.privateGroups`.
        // The parser drops a whitespace-only cancellation, so the view never
        // renders a heading over nothing.
        policies: parseListingPolicyValues({ raw: item.policies }),
        seo: seoObj
            ? {
                  title: seoObj.title == null ? null : String(seoObj.title),
                  description: seoObj.description == null ? null : String(seoObj.description)
              }
            : null,
        tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
        faqs,
        amenities: mapListingAmenities(item.amenities),
        features: mapListingFeatures(item.features),
        owner: ownerObj
            ? {
                  id: String(ownerObj.id || ''),
                  name: ownerObj.name == null ? null : String(ownerObj.name),
                  image: ownerObj.image == null ? null : String(ownerObj.image),
                  createdAt: ownerObj.createdAt == null ? null : String(ownerObj.createdAt)
              }
            : null
    };
}

/**
 * Transforms a raw API partner item into detail props. V7 restores this page
 * on the public key; V6 keeps its public route dark.
 *
 * @param item - Raw partner object from the public API
 * @param locale - Active locale for i18n field resolution
 * @returns Typed PartnerDetailData for the partner detail page
 */
/**
 * Resolves the public partner type `{ slug, name, nameI18n }` (HOS-2336 D5) to
 * the label the page renders: `nameI18n[locale]`, then Spanish, then `name`.
 * A bare string (an API older than HOS-2336) yields `null` here and is carried
 * as `legacyType` instead, so it never renders as "[object Object]" or a raw
 * enum value.
 *
 * @param input - The raw `type` value and the page locale.
 * @returns The label, or `null` when the payload carries no type.
 */
function resolvePartnerTypeLabel({
    type,
    locale
}: {
    readonly type: unknown;
    readonly locale: string;
}): string | null {
    if (!type || typeof type !== 'object') return null;
    const { name, nameI18n } = type as { name?: unknown; nameI18n?: I18nTextLike };
    const label = resolveI18nTextWithLegacyFallback({ i18n: nameI18n, legacy: name, locale });
    return label || null;
}

export function toPartnerDetailProps({
    item,
    locale = 'es'
}: {
    readonly item: Record<string, unknown>;
    readonly locale?: string;
}): PartnerDetailData {
    return {
        slug: String(item.slug || ''),
        name: resolveI18nTextWithLegacyFallback({
            i18n: item.nameI18n as I18nTextLike | string | undefined,
            legacy: item.name,
            locale
        }),
        typeLabel: resolvePartnerTypeLabel({ type: item.type, locale }),
        legacyType: typeof item.type === 'string' && item.type !== '' ? item.type : null,
        description:
            item.description == null
                ? null
                : resolveI18nTextWithLegacyFallback({
                      i18n: item.descriptionI18n as I18nTextLike | string | undefined,
                      legacy: item.description,
                      locale
                  }),
        logoUrl: item.logoUrl == null ? null : String(item.logoUrl),
        websiteUrl: item.websiteUrl == null ? null : String(item.websiteUrl),
        contactInfo:
            item.contactInfo == null
                ? null
                : (item.contactInfo as Readonly<Record<string, unknown>>),
        socialNetworks:
            item.socialNetworks == null
                ? null
                : (item.socialNetworks as Readonly<Record<string, unknown>>)
    };
}

/**
 * Default aspect ratio (width / height) applied to a partner logo mapped for
 * the homepage marquee. The public partner API carries no logo dimension
 * metadata, so every item gets the same documented fallback — see
 * `PartnerData.aspectRatio`'s JSDoc ("~3.5 for typical wide logos").
 */
const DEFAULT_PARTNER_LOGO_ASPECT_RATIO = 3.5;

/**
 * Transforms a raw API partner item to the `PartnerData` shape the homepage
 * `PartnersSection` marquee expects (HOS-172).
 *
 * Callers should filter out items with no `logoUrl` before mapping — the
 * marquee always renders an `<img>` per entry, so a partner with no logo has
 * nothing meaningful to show.
 *
 * @param item - Raw partner object from the public API
 * @returns Typed PartnerData for the partners marquee
 */
export function toPartnerData({ item }: { readonly item: Record<string, unknown> }): PartnerData {
    return {
        // Carried for the logo-click beacon (HOS-1063 A-3). It was already in
        // `PartnerPublicSchema`; this transform was simply dropping it, so the
        // browser only ever received a slug — and `partner_logo_clicks.partner_id`
        // is a uuid.
        id: item.id == null ? undefined : String(item.id),
        name: String(item.name || ''),
        logoPath: String(item.logoUrl || ''),
        url: item.websiteUrl == null ? undefined : String(item.websiteUrl),
        // Public-page visibility comes from the carousel's effective entitlement set.
        slug: item.slug == null ? undefined : String(item.slug),
        hasPublicPage: item.hasPublicPage === true,
        aspectRatio: DEFAULT_PARTNER_LOGO_ASPECT_RATIO
    };
}

/**
 * Converts the JSON-safe effective-set response to numeric client values,
 * including the optional pre-trial DRAFT photo caps (HOS-1721).
 */
export function transformProtectedEffectiveSet(raw: ProtectedEffectiveSetResponse): Omit<
    ProtectedEffectiveSetResponse,
    'entitlements' | 'limits' | 'preTrialDraftLimits'
> & {
    readonly entitlements: Readonly<Record<string, number>>;
    readonly limits: Readonly<Record<string, number>>;
    readonly preTrialDraftLimits?: Readonly<Record<string, number>>;
} {
    const decode = (values: Readonly<Record<string, number | 'Infinity'>>) =>
        Object.fromEntries(
            Object.entries(values).map(([key, value]) => [
                key,
                value === 'Infinity' ? Number.POSITIVE_INFINITY : value
            ])
        );
    const { preTrialDraftLimits, ...rest } = raw;
    return {
        ...rest,
        entitlements: decode(raw.entitlements),
        limits: decode(raw.limits),
        ...(preTrialDraftLimits ? { preTrialDraftLimits: decode(preTrialDraftLimits) } : {})
    };
}
