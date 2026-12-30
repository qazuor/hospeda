/** Listings of a conversion, as the source reader answers them (HOS-55 U13.6). */
import type { ConversionPlan } from '@repo/schemas';
import type {
    ConversionListing,
    ConversionSource
} from '../../../src/services/accommodation-conversion';

/** A readable uuid: the same number is always the same id. */
export const uuid = (number: number): string =>
    `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const day = (number: number): Date => new Date(Date.UTC(2025, 0, number));

type Photo = ConversionListing['photos'][number];

export const photo = (id: string, overrides: Partial<Photo> = {}): Photo => ({
    id,
    updatedAt: day(1),
    state: 'visible',
    isFeatured: false,
    sortOrder: 0,
    ...overrides
});

/** A published cabin with everything a group needs. Listing `n` has photos `n01` and `n02`. */
export function listing(
    number: number,
    overrides: Partial<ConversionListing> = {}
): ConversionListing {
    return {
        id: uuid(number),
        ownerId: uuid(900),
        publicationStatus: 'PUBLISHED',
        deletedAt: null,
        createdAt: day(number),
        firstPublishedAt: day(number),
        family: 'SINGLE',
        unitNoun: null,
        type: 'CABIN',
        slug: `cabin-${number}`,
        name: `Cabin ${number}`,
        summary: `Summary ${number}`,
        description: `Description ${number}`,
        richDescription: null,
        price: { price: 1000 * number, currency: 'ARS' },
        extraInfo: { capacity: 2 + number, minNights: 1, bedrooms: 1, bathrooms: 1 },
        destinationId: uuid(800),
        location: { street: 'San Martin', number: '100' },
        photos: [
            photo(uuid(number * 100 + 1), { isFeatured: true }),
            photo(uuid(number * 100 + 2), { sortOrder: 1 })
        ],
        faqs: [],
        amenityIds: [],
        featureIds: [],
        groups: [],
        units: [],
        areas: [],
        counts: {
            reviews: 0,
            conversations: 0,
            favorites: 0,
            calendars: 0,
            calendarExports: 0,
            promotions: 0
        },
        hasPaidAddon: false,
        ...overrides
    } as ConversionListing;
}

/** Listing 1 is always the target. */
export const sourceOf = (
    listings: readonly ConversionListing[],
    repeatedReviews = 0,
    repeatedCalendars: readonly string[] = []
): ConversionSource => ({
    targetId: uuid(1),
    ownerId: uuid(900),
    listings,
    repeatedReviews,
    repeatedCalendars
});

/** Predictable ids for the groups and units of a proposal, from 500. */
export function countingIds(): () => string {
    let next = 500;
    return () => uuid(next++);
}

/** Gives the group of the target a photo of its own, so every group is complete. */
export function withTargetPhoto(plan: ConversionPlan): ConversionPlan {
    const group = plan.groups.find(({ sourceListingId }) => sourceListingId === uuid(1));
    return {
        ...plan,
        photos: plan.photos.map((item) =>
            item.photoId === uuid(102) && group
                ? { destination: 'GROUP', photoId: item.photoId, groupId: group.id }
                : item
        )
    };
}
