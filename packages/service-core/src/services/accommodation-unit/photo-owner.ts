/**
 * Whose is a photo of `accommodation_media`: of the listing, of one of its unit groups or of one of
 * its common areas (HOS-55).
 *
 * @module services/accommodation-unit/photo-owner
 */
import {
    accommodationCommonAreas,
    accommodations,
    and,
    type DrizzleClient,
    eq,
    isNull,
    type SelectAccommodationCommonArea
} from '@repo/db';
import { type AccommodationFamily, type AccommodationMedia, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';

/**
 * Reads the unit group a photo belongs to.
 *
 * @param input.photo - A row of the media model
 * @returns The id of the group, or `null` when the photo is of the general gallery
 */
export function readPhotoUnitGroupId({
    photo
}: {
    readonly photo: AccommodationMedia;
}): string | null {
    // TYPE-WORKAROUND: the row carries `unitGroupId`, which the entity schema does not declare.
    return (photo as { readonly unitGroupId?: string | null }).unitGroupId ?? null;
}

/**
 * Reads the common area a photo of the general gallery shows.
 *
 * @param input.photo - A row of the media model
 * @returns The id of the area, or `null`
 */
export function readPhotoCommonAreaId({
    photo
}: {
    readonly photo: AccommodationMedia;
}): string | null {
    // TYPE-WORKAROUND: the row carries `commonAreaId`, which the entity schema does not declare.
    return (photo as { readonly commonAreaId?: string | null }).commonAreaId ?? null;
}

/** The refusal of a cover that is the photo of a unit group or of a common area (HOS-55). */
export const coverOwnerError = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER,
        'The photo of a unit or of a common area cannot be the cover of the listing',
        undefined,
        ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER
    );

/**
 * Refuses a cover that shows only a part of the complex or hotel. For a group the table has a CHECK
 * too, which would answer 500.
 *
 * @param input.photo - A live row of the media model
 * @throws {ServiceError} `UNIT_PHOTO_CANNOT_BE_COVER`
 */
export function assertPhotoCanBeCover({ photo }: { readonly photo: AccommodationMedia }): void {
    if (readPhotoUnitGroupId({ photo }) || readPhotoCommonAreaId({ photo }))
        throw coverOwnerError();
}

/**
 * Locks the listing of a photo until the transaction ends. Whoever changes the photos of a complex
 * or hotel takes it first, so no count, order or common area changes in the middle. It checks no
 * permission: the caller already did.
 *
 * @param input.accommodationId - The listing
 * @param input.tx - The transaction of the change
 * @returns Its family; `SINGLE` for a common listing
 */
export async function lockPhotoListing({
    accommodationId,
    tx
}: {
    readonly accommodationId: string;
    readonly tx: DrizzleClient;
}): Promise<AccommodationFamily> {
    const [row] = await tx
        .select({ family: accommodations.family })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .for('update');
    return row?.family ?? 'SINGLE';
}

/**
 * Locks a live common area of a listing the transaction already holds. One of another listing does
 * not exist, even when both have the same owner.
 *
 * @param input.accommodationId - The locked listing
 * @param input.areaId - The area
 * @param input.tx - The transaction of the change
 * @throws {ServiceError} `NOT_FOUND`
 */
export async function lockCommonArea({
    accommodationId,
    areaId,
    tx
}: {
    readonly accommodationId: string;
    readonly areaId: string;
    readonly tx: DrizzleClient;
}): Promise<SelectAccommodationCommonArea> {
    const [area] = await tx
        .select()
        .from(accommodationCommonAreas)
        .where(
            and(
                eq(accommodationCommonAreas.id, areaId),
                eq(accommodationCommonAreas.accommodationId, accommodationId),
                isNull(accommodationCommonAreas.deletedAt)
            )
        )
        .for('update');
    if (!area) throw entityNotFoundError({ entityName: 'accommodationCommonArea' });
    return area;
}
