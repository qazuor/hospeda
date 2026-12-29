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
    type ConnectedFeed,
    type DrizzleClient,
    eq,
    findConnectedFeed,
    isNull,
    sql
} from '@repo/db';
import {
    type OccupancySourceEnum,
    PriceCurrencyEnum,
    ServiceErrorCode,
    UnitGroupInputSchema,
    type UnitGroupOutput
} from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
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

const alreadyConnected = (where: ConnectedFeed): ServiceError =>
    unitRefusal({
        code: ServiceErrorCode.CALENDAR_ALREADY_CONNECTED,
        message: 'That calendar is already connected',
        details: { unitName: where.unitName, listingName: where.listingName }
    });

/** The calendars that some active connections read. One without a digest is not known yet. */
async function readActiveFeeds({
    where,
    tx
}: {
    readonly where: SQL | undefined;
    readonly tx: DrizzleClient;
}): Promise<readonly { readonly provider: OccupancySourceEnum; readonly feedDigest: string }[]> {
    const rows = await tx
        .select({
            provider: accommodationCalendarSync.provider,
            feedDigest: accommodationCalendarSync.feedDigest
        })
        .from(accommodationCalendarSync)
        .where(and(where, eq(accommodationCalendarSync.isActive, true)));
    return rows.flatMap(({ provider, feedDigest }) =>
        feedDigest === null ? [] : [{ provider: provider as OccupancySourceEnum, feedDigest }]
    );
}

/**
 * Refuses a common listing that reads the same calendar twice: its unit could not.
 *
 * @param input.accommodationId - The listing the transaction holds
 * @param input.listingName - Its name, for the refusal
 * @param input.tx - The transaction of the change
 * @throws {ServiceError} `CALENDAR_ALREADY_CONNECTED`
 */
export async function assertNoRepeatedCalendar({
    accommodationId,
    listingName,
    tx
}: {
    readonly accommodationId: string;
    readonly listingName: string;
    readonly tx: DrizzleClient;
}): Promise<void> {
    const feeds = await readActiveFeeds({
        where: ofCommonListing(accommodationId).connections,
        tx
    });
    if (new Set(feeds.map(({ feedDigest }) => feedDigest)).size < feeds.length) {
        throw alreadyConnected({ unitName: null, listingName });
    }
}

/**
 * Tells whether a common listing has calendars, an export link or occupied days.
 *
 * @param input.accommodationId - The listing the transaction holds
 * @param input.tx - The transaction of the change
 */
export async function hasCalendarRows({
    accommodationId,
    tx
}: {
    readonly accommodationId: string;
    readonly tx: DrizzleClient;
}): Promise<boolean> {
    const own = ofCommonListing(accommodationId);
    const [connection] = await tx
        .select({ id: accommodationCalendarSync.id })
        .from(accommodationCalendarSync)
        .where(own.connections)
        .limit(1);
    if (connection) return true;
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

/** The ids of the calendar rows of a common listing. */
export interface CalendarRowIds {
    readonly connectionIds: readonly string[];
    readonly exportIds: readonly string[];
    readonly occupancyIds: readonly string[];
}

/**
 * Reads which rows {@link moveCalendarToUnit} would move. Only their ids: the rows hold credentials
 * and what a guest wrote.
 *
 * @param input.accommodationId - The common listing
 * @param input.tx - The transaction of the change
 */
export async function readCalendarRowIds({
    accommodationId,
    tx
}: {
    readonly accommodationId: string;
    readonly tx: DrizzleClient;
}): Promise<CalendarRowIds> {
    const own = ofCommonListing(accommodationId);
    const connections = await tx
        .select({ id: accommodationCalendarSync.id })
        .from(accommodationCalendarSync)
        .where(own.connections);
    const exports = await tx
        .select({ id: accommodationCalendarExport.id })
        .from(accommodationCalendarExport)
        .where(own.exports);
    const days = await tx
        .select({ id: accommodationOccupancy.id })
        .from(accommodationOccupancy)
        .where(own.days);
    const idsOf = (rows: readonly { readonly id: string }[]) => rows.map(({ id }) => id);
    return {
        connectionIds: idsOf(connections),
        exportIds: idsOf(exports),
        occupancyIds: idsOf(days)
    };
}

/**
 * Gives the whole calendar of a common listing to a unit: its first one, or the one it becomes in
 * the listing it is merged into. That listing has to be a complex or hotel already: until then the
 * unit scope trigger refuses any unit, and for the same trigger the listing and the unit of a row
 * change together. The caller holds the lock of the
 * owner's calendars.
 *
 * The export link keeps the id of the listing as its scope, so the events already published in the
 * owner's other calendars stay the same.
 *
 * @param input.accommodationId - The listing the transaction holds
 * @param input.ownerId - Its owner
 * @param input.unitId - The unit
 * @param input.toAccommodationId - The listing of the unit. By default, the same one
 * @param input.tx - The transaction of the change
 * @throws {ServiceError} `CALENDAR_ALREADY_CONNECTED` when another listing of the owner reads one
 *   of its calendars: two common listings may share it, a unit may not
 */
export async function moveCalendarToUnit({
    accommodationId,
    ownerId,
    unitId,
    toAccommodationId = accommodationId,
    tx
}: {
    readonly accommodationId: string;
    readonly ownerId: string;
    readonly unitId: string;
    readonly toAccommodationId?: string;
    readonly tx: DrizzleClient;
}): Promise<void> {
    const own = ofCommonListing(accommodationId);
    const place = { accommodationId: toAccommodationId, unitId };
    await tx.update(accommodationCalendarSync).set(place).where(own.connections);
    const feeds = await readActiveFeeds({
        where: and(
            eq(accommodationCalendarSync.accommodationId, toAccommodationId),
            eq(accommodationCalendarSync.unitId, unitId)
        ),
        tx
    });
    for (const { provider, feedDigest } of feeds) {
        const connected = await findConnectedFeed({
            db: tx,
            ownerId,
            scope: { ...place, provider },
            feedDigest
        });
        if (connected !== null) throw alreadyConnected(connected);
    }
    await tx
        .update(accommodationCalendarExport)
        .set({
            ...place,
            // The columns read here still have what they had before this update.
            uidScope: sql`COALESCE(${accommodationCalendarExport.uidScope}, ${accommodationCalendarExport.accommodationId})`
        })
        .where(own.exports);
    await tx.update(accommodationOccupancy).set(place).where(own.days);
}
