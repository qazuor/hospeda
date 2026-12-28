import type { VenuePublic } from '@repo/schemas';
import { resolveVenuePinCoordinates } from '@repo/schemas';
import type { AccommodationListingItem } from '@/components/maps/ListingMap.client';
import type { MapSidebarCardData } from '@/components/maps/MapCardsSidebar.client';
import { loadListingMapResults } from '@/lib/accommodation-map-results';
import { experiencesApi, venueApi } from '@/lib/api/endpoints';
import { toExperienceCardProps, toVenueCardProps } from '@/lib/api/transforms';
import { resolveExperiencePriceDisplay } from '@/lib/experience/price-display';
import { formatPrice } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** Route and copy for each public map that uses exact listing coordinates. */
export const PUBLIC_MAP_CONFIG = {
    venue: {
        path: 'comer-y-salir',
        crumb: 'eatAndDrink',
        kind: 'venues',
        unlocatedKey: 'ui.listing.unlocatedVenues'
    },
    experience: {
        path: 'experiencias',
        crumb: 'experiences',
        kind: 'experiences',
        unlocatedKey: 'ui.listing.unlocatedExperiences'
    }
} as const;

/** Public maps fed by the existing venue and experience listing APIs. */
export type PublicMapVertical = keyof typeof PUBLIC_MAP_CONFIG;

const sortOptions = new Map<string, { sortBy: string; sortOrder: 'asc' | 'desc' }>([
    ['featured', { sortBy: 'isFeatured', sortOrder: 'desc' }],
    ['ratingDesc', { sortBy: 'averageRating', sortOrder: 'desc' }],
    ['newest', { sortBy: 'createdAt', sortOrder: 'desc' }],
    ['nameAsc', { sortBy: 'name', sortOrder: 'asc' }]
]);

const filterKeys = [
    'q',
    'destinationId',
    'type',
    'isFeatured',
    'minRating',
    'amenities',
    'features',
    'priceRange',
    'sortBy'
] as const;

/** Keep the filter sidebar, list URL and public API query in agreement. */
export function readPublicMapFilters({ searchParams }: { readonly searchParams: URLSearchParams }) {
    const initialParams = Object.fromEntries(
        filterKeys.flatMap((key) => {
            const value = searchParams.get(key);
            return value ? [[key, value]] : [];
        })
    );
    const {
        q,
        destinationId,
        type,
        isFeatured,
        minRating,
        amenities,
        features,
        sortBy,
        priceRange
    } = initialParams;
    const filters = {
        q,
        destinationId,
        type,
        amenities,
        features,
        isFeatured: isFeatured === 'true' ? true : undefined,
        minRating: minRating === undefined ? undefined : Number(minRating),
        ...(sortOptions.get(sortBy ?? '') ?? sortOptions.get('featured'))
    };
    return { initialParams, filters, priceRange, sortKeys: [...sortOptions.keys()] };
}

type MapCard = AccommodationListingItem & MapSidebarCardData;
type Card = ReturnType<typeof toVenueCardProps> | ReturnType<typeof toExperienceCardProps>;

function toMapCard({
    card,
    lat,
    lng,
    entityType,
    path,
    locale,
    copy
}: {
    readonly card: Card;
    readonly lat: unknown;
    readonly lng: unknown;
    readonly entityType: 'VENUE' | 'EXPERIENCE';
    readonly path: string;
    readonly locale: SupportedLocale;
    readonly copy: Pick<
        MapCard,
        | 'typeLabel'
        | 'priceLabel'
        | 'priceFromLabel'
        | 'pricePerNightLabel'
        | 'priceConsultLabel'
        | 'ctaLabel'
    >;
}): MapCard | null {
    if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180
    )
        return null;
    const { t, tPlural } = createTranslations(locale);
    return {
        id: card.id,
        slug: card.slug,
        name: card.name,
        summary: card.summary,
        cityName: card.destinationName,
        thumbnailUrl: card.featuredImage.url,
        averageRating: card.averageRating,
        reviewsCount: card.reviewsCount,
        reviewsLabel: tPlural('review.list.totalReviews', card.reviewsCount, {
            count: card.reviewsCount
        }),
        isFeatured: card.isFeatured,
        featuredLabel: t('home.accommodations.badge.featured'),
        detailHref: buildUrl({ locale, path: `${path}/${card.slug}` }),
        approximateLocation: { lat, lng, radiusMeters: 0 },
        entityType,
        ...copy
    };
}

/** Collect public map cards using each listing's actual public location fields. */
export function loadPublicListingMap({
    vertical,
    locale,
    searchParams,
    displayCap
}: {
    readonly vertical: PublicMapVertical;
    readonly locale: SupportedLocale;
    readonly searchParams: URLSearchParams;
    /** Maximum rows returned as cards; counts still cover every located row. */
    readonly displayCap?: number;
}) {
    const { filters, priceRange } = readPublicMapFilters({ searchParams });
    const { t } = createTranslations(locale);
    const loaders = {
        venue: () =>
            loadListingMapResults({
                displayCap,
                list: (pagination) => venueApi.list({ ...filters, priceRange, ...pagination }),
                project: (item: VenuePublic) => {
                    // The API nests the pin under `location.coordinates`; the shared
                    // resolver reads the flat `{ lat, long }` shape.
                    const coordinates = item.location?.coordinates;
                    const point = resolveVenuePinCoordinates({
                        location: { lat: coordinates?.lat, long: coordinates?.long }
                    });
                    if (!point) return null;
                    const card = toVenueCardProps({ item, locale });
                    return toMapCard({
                        card,
                        ...point,
                        entityType: 'VENUE',
                        path: PUBLIC_MAP_CONFIG.venue.path,
                        locale,
                        copy: {
                            typeLabel: t(`venue.types.${card.type}`, card.type),
                            priceLabel: card.priceRange
                                ? t(`venue.card.priceRange.${card.priceRange}`)
                                : undefined,
                            ctaLabel: t('common.card.viewVenue')
                        }
                    });
                }
            }),
        experience: () =>
            loadListingMapResults({
                displayCap,
                list: (pagination) => experiencesApi.list({ ...filters, ...pagination }),
                project: (item: Record<string, unknown>) => {
                    const card = toExperienceCardProps({ item, locale });
                    const price = resolveExperiencePriceDisplay(card);
                    return toMapCard({
                        card,
                        lat: item.meetingPointLat,
                        lng: item.meetingPointLong,
                        entityType: 'EXPERIENCE',
                        path: PUBLIC_MAP_CONFIG.experience.path,
                        locale,
                        copy: {
                            typeLabel: t(`experience.type.${card.type}`, card.type),
                            priceLabel:
                                price.kind === 'on-request'
                                    ? undefined
                                    : formatPrice({
                                          amount: price.cents / 100,
                                          currency: 'ARS',
                                          locale
                                      }),
                            priceFromLabel: t('experience.priceFrom'),
                            pricePerNightLabel: card.priceUnit
                                ? t(`experience.priceUnit.${card.priceUnit}`)
                                : undefined,
                            priceConsultLabel: t('experience.priceOnRequest'),
                            ctaLabel: t('common.card.viewExperience')
                        }
                    });
                }
            })
    } satisfies Record<PublicMapVertical, () => Promise<unknown>>;
    return loaders[vertical]();
}
