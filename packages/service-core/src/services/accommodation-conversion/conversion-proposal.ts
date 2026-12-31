/**
 * The plan the admin starts from (HOS-55, U13.6, docs/06 section 4). Pure: it reads nothing and
 * writes nothing, and the admin can change all of it.
 *
 * @module services/accommodation-conversion/conversion-proposal
 */
import {
    ACCOMMODATION_TYPES_BY_FAMILY,
    type AccommodationConversionTargetFamily,
    AccommodationTypeEnum,
    type ConversionPlan,
    type ConversionPlanAmenity,
    type ConversionPlanGroup,
    type ConversionPlanPhoto,
    PriceCurrencyEnum,
    PriceCurrencyEnumSchema,
    UNIT_GROUP_MAX_PRICE_MINOR,
    type UnitNoun
} from '@repo/schemas';
import { currencyOfExisting } from './conversion-impediments';
import {
    type ConversionListing,
    type ConversionSource,
    existingTargetOf
} from './conversion-source-reader';

/** The word for the units of a class. Every class of a hotel has rooms. */
const NOUN_BY_TYPE: Readonly<Partial<Record<AccommodationTypeEnum, UnitNoun>>> = {
    [AccommodationTypeEnum.CABIN]: 'CABIN',
    [AccommodationTypeEnum.APARTMENT]: 'APARTMENT',
    [AccommodationTypeEnum.HOUSE]: 'HOUSE'
};

/** The longest name of a group and of a unit. */
const MAX_GROUP_NAME = 80;
const MAX_UNIT_NAME = 60;

/**
 * Turns an amount with decimals into minor units, rounding half up on the decimal digits and not
 * on the binary product: `1.005 * 100` is `100.49999999999999`, one centavo short.
 *
 * @param amount - The amount, in units of the currency
 * @returns The integer minor units, or `null` when a group cannot store them
 */
export function toPriceMinor(amount: number): number | null {
    // Shifting the exponent of the written number is exact. An amount already written with an
    // exponent is far out of range and gives NaN.
    const minor = Math.round(Number(`${amount}e2`));
    return minor > 0 && minor <= UNIT_GROUP_MAX_PRICE_MINOR ? minor : null;
}

/** The price of a listing as a group stores it. With no currency it is ARS, as everywhere. */
function priceOf({
    price
}: ConversionListing): Pick<ConversionPlanGroup, 'priceMinor' | 'currency'> {
    const currency = PriceCurrencyEnumSchema.safeParse(price?.currency ?? PriceCurrencyEnum.ARS);
    // An amount in a currency nobody knows is not an amount in pesos.
    if (!currency.success) return { priceMinor: null, currency: PriceCurrencyEnum.ARS };
    return {
        priceMinor: typeof price?.price === 'number' ? toPriceMinor(price.price) : null,
        currency: currency.data
    };
}

/** An integer of `extra_info`, or `null` when it is missing or a group cannot hold it. */
function extraInfoValue(
    listing: ConversionListing,
    key: 'capacity' | 'bedrooms' | 'bathrooms',
    { min, max }: { readonly min: number; readonly max: number }
): number | null {
    const value = listing.extraInfo?.[key];
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
        ? value
        : null;
}

/** Cuts by characters, so an emoji is never split in two. */
const cut = (name: string, max: number): string => [...name.trim()].slice(0, max).join('').trim();

/** Names each unit like its listing, adding a number to the ones that repeat or are used already. */
function nameUnits(names: readonly string[], used: readonly string[]): readonly string[] {
    const taken = new Set<string>(used.map((name) => name.trim().toLowerCase()));
    return names.map((name) => {
        let candidate = cut(name, MAX_UNIT_NAME);
        for (let number = 2; taken.has(candidate.toLowerCase()); number += 1) {
            const suffix = ` ${number}`;
            candidate = `${cut(name, MAX_UNIT_NAME - suffix.length)}${suffix}`;
        }
        taken.add(candidate.toLowerCase());
        return candidate;
    });
}

/** Input of {@link buildConversionProposal}. */
export interface BuildConversionProposalInput {
    readonly source: ConversionSource;
    /** Not used when the target already is a complex or hotel: it keeps its own. */
    readonly family: AccommodationConversionTargetFamily;
    /** Makes the ids of the groups and units. Defaults to random ones. */
    readonly newId?: () => string;
}

/**
 * Builds the first plan: one group and one unit per listing, the target first and the others from
 * the oldest. An amenity in every listing is of the whole place. The photos of the target stay in
 * the general gallery and those of the origins go to their group; the only cover is the one of the
 * target, if it was approved. The target keeps its features, and none of an origin is added.
 *
 * To a target that already is a complex or hotel it only adds: one new group with one unit per
 * origin, whose amenities all stay in its group. Joining a group the target has is up to the admin.
 *
 * A listing without a price, or without a value a group needs, leaves its group incomplete. The
 * number of beds of a listing does not say of which kind they are, so the beds start empty.
 *
 * @param input - {@link BuildConversionProposalInput}
 */
export function buildConversionProposal({
    source,
    family,
    newId = () => crypto.randomUUID()
}: BuildConversionProposalInput): ConversionPlan {
    const target = source.listings.find(({ id }) => id === source.targetId);
    if (!target) throw new Error('The target listing is not among the ones read');
    const origins = source.listings
        .filter(({ id }) => id !== target.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1));
    const existing = existingTargetOf(source);
    // What is distributed: nothing of a target that has units already.
    const listings = existing ? origins : [target, ...origins];

    const types = ACCOMMODATION_TYPES_BY_FAMILY[family];
    const type =
        existing || types.includes(target.type as AccommodationTypeEnum)
            ? (target.type as AccommodationTypeEnum)
            : (types[0] as AccommodationTypeEnum);

    const groupIds = new Map(listings.map(({ id }) => [id, newId()]));
    const groupOf = (listingId: string) => groupIds.get(listingId) as string;
    const unitNames = nameUnits(
        listings.map(({ name }) => name),
        target.units.map(({ name }) => name)
    );

    const amenityIds = [...new Set(listings.flatMap((listing) => listing.amenityIds))]
        .filter((id) => !existing?.amenityIds.includes(id))
        .sort();
    const amenities = amenityIds.map((amenityId): ConversionPlanAmenity => {
        const having = listings.filter((listing) => listing.amenityIds.includes(amenityId));
        return !existing && having.length === listings.length
            ? { scope: 'ALL', amenityId }
            : { scope: 'UNIT', amenityId, groupIds: having.map(({ id }) => groupOf(id)) };
    });

    const photosOf = (listing: ConversionListing) =>
        [...listing.photos].sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
    const photos = listings.flatMap((listing) =>
        photosOf(listing).map(({ id: photoId, state }): ConversionPlanPhoto => {
            if (state === 'archived') return { destination: 'ARCHIVED', photoId };
            return listing.id === target.id
                ? { destination: 'GENERAL', photoId }
                : { destination: 'GROUP', photoId, groupId: groupOf(listing.id) };
        })
    );

    return {
        family: (existing?.family ?? family) as AccommodationConversionTargetFamily,
        type,
        unitNoun: existing?.unitNoun ?? NOUN_BY_TYPE[type] ?? 'ROOM',
        texts: { name: target.id, summary: target.id, description: target.id },
        groups: listings.map((listing) => ({
            id: groupOf(listing.id),
            sourceListingId: listing.id,
            name: cut(listing.name, MAX_GROUP_NAME),
            saleMode: 'UNIT',
            ...(existing && typeof listing.price?.price !== 'number'
                ? { priceMinor: null, currency: currencyOfExisting(existing) }
                : priceOf(listing)),
            capacity: extraInfoValue(listing, 'capacity', { min: 1, max: 100 }),
            bedrooms: extraInfoValue(listing, 'bedrooms', { min: 0, max: 50 }),
            bathrooms: extraInfoValue(listing, 'bathrooms', { min: 0, max: 50 }),
            bathroomKind: 'PRIVATE',
            beds: [],
            areaM2: null
        })),
        units: listings.map((listing, index) => ({
            id: newId(),
            groupId: groupOf(listing.id),
            name: unitNames[index] as string,
            sourceListingId: listing.id
        })),
        amenities,
        addedFeatureIds: [],
        photos,
        // A target with units keeps its cover, so the plan chooses none.
        coverPhotoId: existing
            ? null
            : (target.photos.find(
                  ({ isFeatured, isApproved, state }) =>
                      isFeatured && isApproved && state === 'visible'
              )?.id ?? null),
        verifiedAddresses: [],
        priceCorrections: []
    };
}
