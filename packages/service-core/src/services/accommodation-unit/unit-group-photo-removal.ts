/**
 * How the photo of a unit group is removed (HOS-55). The row goes first and the file last, the
 * opposite of a photo of the general gallery: whether it may be removed at all is only known under
 * the locks, and no lock is held while the storage answers.
 *
 * The file is never lost track of: the row is committed as removed AND marked for its remote
 * deletion, the mark `listing-remote-deletion-retry` works from. When the storage fails, or the
 * process dies in between, that daily run deletes the file.
 *
 * @module services/accommodation-unit/unit-group-photo-removal
 */
import {
    accommodationMedia,
    accommodationMediaModel,
    and,
    type DrizzleClient,
    eq,
    getDb,
    isNull
} from '@repo/db';
import type { ImageProvider } from '@repo/media/server';
import type { AccommodationMedia } from '@repo/schemas';
import { entityNotFoundError } from '../../utils/not-found';
import type { ServiceLogger } from '../../utils/service-logger';
import { deleteMediaAssetOrThrow, resolveDeletablePublicId } from '../media/delete-media-asset';
import { lockPhotoListing } from './photo-owner';
import { assertPublishedGroupKeeps } from './published-unit-requirement';
import { lockUnitGroup } from './unit-listing-lock';

/** A photo of a unit group that is being removed. */
interface UnitGroupPhoto {
    readonly photo: AccommodationMedia;
    readonly unitGroupId: string;
}

/**
 * Takes the listing, the photo and its group, in that order, and refuses removing the last photo
 * that can be shown of a group with a published unit.
 *
 * @param input.photo - The photo, as read before the locks
 * @param input.unitGroupId - Its group
 * @param input.tx - The transaction of the removal
 * @throws {ServiceError} `NOT_FOUND` when somebody removed or moved it meanwhile;
 *   `PUBLISHED_UNIT_REQUIREMENT` when the group needs it
 */
export async function lockRemovableUnitGroupPhoto({
    photo,
    unitGroupId,
    tx
}: UnitGroupPhoto & { readonly tx: DrizzleClient }): Promise<void> {
    const { accommodationId } = photo;
    await lockPhotoListing({ accommodationId, tx });
    const [row] = await tx
        .select({ state: accommodationMedia.state })
        .from(accommodationMedia)
        .where(
            and(
                eq(accommodationMedia.id, photo.id),
                eq(accommodationMedia.accommodationId, accommodationId),
                eq(accommodationMedia.unitGroupId, unitGroupId),
                isNull(accommodationMedia.deletedAt)
            )
        )
        .for('update');
    if (!row) throw entityNotFoundError({ entityName: 'accommodationMedia' });
    await lockUnitGroup({ accommodationId, groupId: unitGroupId, tx });
    if (row.state !== 'visible') return;

    const { items } = await accommodationMediaModel.findByAccommodation({
        accommodationId,
        owner: { unitGroupId },
        state: 'visible',
        pageSize: 2,
        tx
    });
    if (items.some(({ id }) => id !== photo.id)) return;
    await assertPublishedGroupKeeps({ unitGroupId, before: [], after: ['photo'], tx });
}

/**
 * Marks the file of a removed photo for its remote deletion, in the transaction that removes the
 * row. Does nothing when there is no file of ours or no storage configured.
 *
 * @param input.photo - The photo
 * @param input.provider - The storage, or `null`
 * @param input.tx - The transaction of the removal
 */
export async function markUnitGroupPhotoFile({
    photo,
    provider,
    tx
}: {
    readonly photo: AccommodationMedia;
    readonly provider: ImageProvider | null;
    readonly tx: DrizzleClient;
}): Promise<void> {
    const publicId = resolveDeletablePublicId(photo);
    if (!provider || !publicId) return;
    // The retry reads the column alone: an old row only has its id inside the URL.
    await tx
        .update(accommodationMedia)
        .set({ publicId, remoteDeletionPendingAt: new Date() })
        .where(eq(accommodationMedia.id, photo.id));
}

/**
 * Deletes the file of a photo whose removal is already committed, and clears its mark. It never
 * throws: the photo is gone for everybody, and a file that stays keeps its mark for the daily run.
 *
 * @param input.photo - The photo
 * @param input.provider - The storage, or `null`
 * @param input.logger - Where a failure is told
 */
export async function deleteUnitGroupPhotoFile({
    photo,
    provider,
    logger
}: {
    readonly photo: AccommodationMedia;
    readonly provider: ImageProvider | null;
    readonly logger: ServiceLogger;
}): Promise<void> {
    try {
        await deleteMediaAssetOrThrow({ provider, row: photo, logger });
        await getDb()
            .update(accommodationMedia)
            .set({ remoteDeletionPendingAt: null })
            .where(eq(accommodationMedia.id, photo.id));
    } catch (error) {
        logger.error(
            { error, mediaId: photo.id, accommodationId: photo.accommodationId },
            '[media] The file of a removed unit photo was not deleted; the daily retry will do it'
        );
    }
}
