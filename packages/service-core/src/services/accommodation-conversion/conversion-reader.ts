/**
 * What the admin and the owner read of a conversion (HOS-55, U13.13), besides the preview and the
 * proposal. Who may read is decided here, not only in the route.
 *
 * @module services/accommodation-conversion/conversion-reader
 */
import {
    type AccommodationConversionListing,
    accommodationConversionModel,
    accommodations,
    and,
    eq,
    getDb,
    isNull,
    type SelectAccommodationConversion
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { conversionNotFound, hasConvertPermission } from './conversion-access';

/** An owned listing, for a request. */
export type OwnListing = Pick<typeof accommodations.$inferSelect, 'id' | 'family'>;

/**
 * Reads a listing of the actor. One that does not exist, was deleted or is of somebody else is the
 * same 404, even for staff: these reads are the ones of the owner.
 *
 * @param input.actor - Who asks
 * @param input.accommodationId - The listing
 */
export async function readOwnListing({
    actor,
    accommodationId
}: {
    readonly actor: Actor;
    readonly accommodationId: string;
}): Promise<OwnListing> {
    const [listing] = await getDb()
        .select({
            id: accommodations.id,
            family: accommodations.family,
            ownerId: accommodations.ownerId
        })
        .from(accommodations)
        .where(and(eq(accommodations.id, accommodationId), isNull(accommodations.deletedAt)));
    if (!listing || listing.ownerId !== actor.id) {
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
    }
    return { id: listing.id, family: listing.family };
}

/**
 * Finds the open conversion a listing of the actor takes part in, as the one that stays or as one
 * that joins it.
 *
 * @param input.actor - The owner
 * @param input.accommodationId - The listing
 * @returns The conversion, or `null` when there is none
 */
export async function findOwnOpenConversion(input: {
    readonly actor: Actor;
    readonly accommodationId: string;
}): Promise<SelectAccommodationConversion | null> {
    const { id } = await readOwnListing(input);
    const [source] = await accommodationConversionModel.findOpenSourcesByAccommodationIds([id]);
    if (!source) return null;
    const conversion = await accommodationConversionModel.findById(source.conversionId);
    // The listing may have changed hands since: the conversion is of who had it.
    return conversion?.ownerId === input.actor.id ? conversion : null;
}

/**
 * Checks that a conversion is the one of a listing of the actor. Anything else is the same 404: a
 * conversion of somebody else, or one of the actor's that keeps another listing.
 *
 * @param input.actor - The owner
 * @param input.accommodationId - The listing that stays
 * @param input.conversionId - The conversion
 */
export async function assertOwnConversion({
    actor,
    accommodationId,
    conversionId
}: {
    readonly actor: Actor;
    readonly accommodationId: string;
    readonly conversionId: string;
}): Promise<void> {
    await readOwnListing({ actor, accommodationId });
    const conversion = await accommodationConversionModel.findById(conversionId);
    if (conversion?.ownerId !== actor.id || conversion.targetAccommodationId !== accommodationId) {
        throw conversionNotFound();
    }
}

/**
 * Reads a conversion and the listings that take part in it, for staff.
 *
 * @param input.actor - Must carry `ACCOMMODATION_CONVERT`
 * @param input.conversionId - The conversion
 */
export async function readConversionForStaff({
    actor,
    conversionId
}: {
    readonly actor: Actor;
    readonly conversionId: string;
}): Promise<{
    readonly conversion: SelectAccommodationConversion;
    readonly listings: readonly AccommodationConversionListing[];
}> {
    if (!hasConvertPermission(actor)) throw conversionNotFound();
    const conversion = await accommodationConversionModel.findById(conversionId);
    if (!conversion) throw conversionNotFound();
    return { conversion, listings: await accommodationConversionModel.listListings(conversionId) };
}
