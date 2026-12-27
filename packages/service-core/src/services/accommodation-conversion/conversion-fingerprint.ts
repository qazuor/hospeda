/**
 * What the owner accepts when accepting a conversion, as one hash (HOS-55, U13.6, docs/06
 * section 3). It changes when something the plan uses changes, and only then.
 *
 * What is of a listing and decides something the owner saw is in: also its first publication, which
 * settles whose unit is covered and whose is stored when they do not all fit. It is the value the
 * order reads, so a late event and the fallback to the creation count alike.
 *
 * What is of the account is out: the cap of the owner's plan and the units their other listings
 * use. They change without anybody touching the conversion, and applying it reads them again under
 * lock (docs/06, U13.8), so they do not make the owner accept twice.
 *
 * The `updated_at` of the listing is left out on purpose: a new review moves it when the average
 * is recomputed, and uploading a photo does not. Averages, counters and the numbers of the preview
 * are out too: reviews, inquiries and bookings are read when the conversion is applied.
 *
 * @module services/accommodation-conversion/conversion-fingerprint
 */
import { createHash } from 'node:crypto';
import type { ConversionPlan } from '@repo/schemas';
import type {
    ConversionListing,
    ConversionRow,
    ConversionSource
} from './conversion-source-reader';

/** Compares by code unit: the order cannot depend on the locale of the process. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Writes a value as JSON with every key in order. Lists keep theirs: the caller sorts them. */
function canonicalJson(value: unknown): string {
    return JSON.stringify(value, (_key, item: unknown) =>
        item !== null && typeof item === 'object' && !Array.isArray(item)
            ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => compare(a, b)))
            : item
    );
}

const sha256 = (value: unknown): string =>
    createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');

/** Sorts a list that has no order of its own. */
const sortedBy = <T>(items: readonly T[], key: (item: T) => string): T[] =>
    [...items].sort((a, b) => compare(key(a), key(b)));

const rows = (items: readonly ConversionRow[]) =>
    sortedBy(items, ({ id }) => id).map(({ id, updatedAt }) => [id, updatedAt.toISOString()]);

/** The address, without the point on the map: the plan compares and shows only the address. */
function addressOf({ location }: ConversionListing) {
    if (!location) return null;
    const { coordinates: _coordinates, ...address } = location;
    return address;
}

const listingFacts = (listing: ConversionListing) => ({
    id: listing.id,
    ownerId: listing.ownerId,
    publicationStatus: listing.publicationStatus,
    firstPublishedAt: listing.firstPublishedAt?.toISOString() ?? null,
    deletedAt: listing.deletedAt?.toISOString() ?? null,
    family: listing.family,
    unitNoun: listing.unitNoun,
    type: listing.type,
    slug: listing.slug,
    name: listing.name,
    summary: listing.summary,
    description: listing.description,
    richDescription: listing.richDescription,
    price: listing.price,
    extraInfo: listing.extraInfo,
    destinationId: listing.destinationId,
    address: addressOf(listing),
    photos: rows(listing.photos),
    faqs: rows(listing.faqs),
    amenityIds: [...listing.amenityIds].sort(compare),
    featureIds: [...listing.featureIds].sort(compare),
    groups: rows(listing.groups),
    units: rows(listing.units),
    areas: rows(listing.areas)
});

/**
 * The fingerprint of the listings of a conversion. The order in which they were read never matters.
 *
 * @param input.source - What was read
 * @returns SHA-256, in hexadecimal
 */
export function computeConversionFingerprint({
    source
}: {
    readonly source: ConversionSource;
}): string {
    return sha256({
        targetId: source.targetId,
        listings: sortedBy(source.listings, ({ id }) => id).map(listingFacts)
    });
}

/**
 * The `plan_hash`: the plan and the fingerprint of its listings. The order of the groups and of
 * the units is part of the plan; the one of the other lists means nothing.
 *
 * @param input.plan - The plan, already validated
 * @param input.source - What was read
 * @returns SHA-256, in hexadecimal
 */
export function computeConversionPlanHash({
    plan,
    source
}: {
    readonly plan: ConversionPlan;
    readonly source: ConversionSource;
}): string {
    return sha256({
        fingerprint: computeConversionFingerprint({ source }),
        plan: {
            ...plan,
            amenities: sortedBy(plan.amenities, ({ amenityId }) => amenityId).map((amenity) =>
                amenity.scope === 'UNIT'
                    ? { ...amenity, groupIds: [...amenity.groupIds].sort(compare) }
                    : amenity
            ),
            addedFeatureIds: [...plan.addedFeatureIds].sort(compare),
            photos: sortedBy(plan.photos, ({ photoId }) => photoId),
            verifiedAddresses: sortedBy(plan.verifiedAddresses, ({ listingId }) => listingId),
            priceCorrections: sortedBy(plan.priceCorrections, ({ listingId }) => listingId)
        }
    });
}
