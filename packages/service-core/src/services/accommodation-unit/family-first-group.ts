/**
 * What a common listing brings to its first unit when it becomes a complex or hotel (HOS-55): its
 * price, capacity and rooms go to the group, and its calendar to the unit.
 *
 * @module services/accommodation-unit/family-first-group
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationOccupancy,
    and,
    type DrizzleClient,
    eq,
    isNull,
    sql
} from '@repo/db';
import {
    PriceCurrencyEnum,
    ServiceErrorCode,
    UnitGroupInputSchema,
    type UnitGroupOutput
} from '@repo/schemas';
import { ServiceError } from '../../types';
import { toPriceMinor } from '../accommodation-conversion/conversion-proposal';
import { unitRefusal } from './unit-listing-lock';

/** The longest name a group may have. */
const MAX_GROUP_NAME = 80;

/** The stored columns of a common listing the first group reads. */
export interface CommonListingValues {
    readonly name: string;
    /** In pesos. */
    readonly price: Readonly<Record<string, unknown>> | null;
    readonly extraInfo: Readonly<Record<string, unknown>> | null;
}

/** The first group of a listing, checked and with its price in centavos. */
export type FirstGroupValues = Omit<UnitGroupOutput, 'unitCount'>;

/** Builds the refusal of a value of the listing that no group can store. */
function doesNotFit(problems: readonly { readonly field: string; readonly messageKey: string }[]) {
    return new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        `Fields that do not fit a unit group: ${problems.map(({ field }) => field).join(', ')}`,
        problems
    );
}

/**
 * Reads the first group from the values of a common listing. A price of 0 is a price the owner has
 * not set, so it stays empty.
 *
 * @param input.listing - The common listing
 * @returns The group, and whether the listing had any value of its own
 * @throws {ServiceError} `VALIDATION_ERROR` naming each value a group cannot store: a listing
 *   admits more guests and rooms than a group
 */
export function readFirstGroup({ listing }: { readonly listing: CommonListingValues }): {
    readonly values: FirstGroupValues;
    readonly hasValues: boolean;
} {
    const { price, extraInfo } = listing;
    const own = {
        capacity: extraInfo?.capacity ?? undefined,
        bedrooms: extraInfo?.bedrooms ?? undefined,
        bathrooms: extraInfo?.bathrooms ?? undefined
    };
    const amount = price?.price === 0 ? undefined : (price?.price ?? undefined);
    // The only conversion to centavos: the schema below never sees the price.
    const priceMinor = typeof amount === 'number' ? toPriceMinor(amount) : null;
    const parsed = UnitGroupInputSchema.safeParse({
        ...own,
        // By characters, so an emoji is never split in two.
        name: [...listing.name.trim()].slice(0, MAX_GROUP_NAME).join(''),
        currency: price?.currency ?? PriceCurrencyEnum.ARS,
        unitCount: 1
    });
    const problems = [
        ...(amount !== undefined && priceMinor === null
            ? [{ field: 'price', messageKey: 'zodError.accommodationUnitGroup.price.invalid' }]
            : []),
        ...(parsed.error?.issues ?? []).map(({ path, message }) => ({
            field: path.join('.'),
            messageKey: message
        }))
    ];
    if (!parsed.success || problems.length > 0) throw doesNotFit(problems);
    const { unitCount: _one, ...values } = parsed.data;
    return {
        values: { ...values, priceMinor: priceMinor ?? undefined },
        hasValues: amount !== undefined || Object.values(own).some((value) => value !== undefined)
    };
}

/** The calendar rows of a common listing: the ones without a unit. */
const ofCommonListing = (accommodationId: string) => ({
    // A connection already waiting for its revocation stays as it is.
    connections: and(
        eq(accommodationCalendarSync.accommodationId, accommodationId),
        isNull(accommodationCalendarSync.unitId),
        isNull(accommodationCalendarSync.remoteDeletionPendingAt)
    ),
    exports: and(
        eq(accommodationCalendarExport.accommodationId, accommodationId),
        isNull(accommodationCalendarExport.unitId)
    ),
    days: and(
        eq(accommodationOccupancy.accommodationId, accommodationId),
        isNull(accommodationOccupancy.unitId)
    )
});

/**
 * Tells whether a common listing has calendars, an export link or occupied days.
 *
 * @param input.accommodationId - The listing the transaction holds
 * @param input.listingName - Its name, for the refusal
 * @param input.tx - The transaction of the change
 * @throws {ServiceError} `CALENDAR_ALREADY_CONNECTED` when two of its connections read the same
 *   calendar: a common listing may have it twice and a unit may not
 */
export async function hasCalendarRows({
    accommodationId,
    listingName,
    tx
}: {
    readonly accommodationId: string;
    readonly listingName: string;
    readonly tx: DrizzleClient;
}): Promise<boolean> {
    const own = ofCommonListing(accommodationId);
    const connections = await tx
        .select({
            isActive: accommodationCalendarSync.isActive,
            feedDigest: accommodationCalendarSync.feedDigest
        })
        .from(accommodationCalendarSync)
        .where(own.connections);
    const digests = connections.flatMap(({ isActive, feedDigest }) =>
        isActive && feedDigest !== null ? [feedDigest] : []
    );
    if (new Set(digests).size < digests.length) {
        throw unitRefusal({
            code: ServiceErrorCode.CALENDAR_ALREADY_CONNECTED,
            message: 'The listing reads the same calendar twice',
            details: { unitName: null, listingName }
        });
    }
    if (connections.length > 0) return true;
    const [link] = await tx
        .select({ id: accommodationCalendarExport.id })
        .from(accommodationCalendarExport)
        .where(own.exports)
        .limit(1);
    if (link) return true;
    const [day] = await tx
        .select({ id: accommodationOccupancy.id })
        .from(accommodationOccupancy)
        .where(own.days)
        .limit(1);
    return day !== undefined;
}

/**
 * Gives the whole calendar of a common listing to its first unit. The family has to be changed
 * already: until then the unit scope trigger refuses any unit.
 *
 * The export link keeps the id of the listing as its scope, so the events already published in the
 * owner's other calendars stay the same.
 *
 * @param input.accommodationId - The listing the transaction holds
 * @param input.unitId - Its first unit
 * @param input.tx - The transaction of the change
 */
export async function moveCalendarToUnit({
    accommodationId,
    unitId,
    tx
}: {
    readonly accommodationId: string;
    readonly unitId: string;
    readonly tx: DrizzleClient;
}): Promise<void> {
    const own = ofCommonListing(accommodationId);
    await tx.update(accommodationCalendarSync).set({ unitId }).where(own.connections);
    await tx
        .update(accommodationCalendarExport)
        .set({
            unitId,
            uidScope: sql`COALESCE(${accommodationCalendarExport.uidScope}, ${accommodationCalendarExport.accommodationId})`
        })
        .where(own.exports);
    await tx.update(accommodationOccupancy).set({ unitId }).where(own.days);
}
