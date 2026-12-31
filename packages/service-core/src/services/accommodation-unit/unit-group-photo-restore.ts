/**
 * How the photo of a unit group comes back from the archive (HOS-55): only when its group has room
 * under `max_photos_per_unit`.
 *
 * @module services/accommodation-unit/unit-group-photo-restore
 */
import { accommodationMediaModel, type DrizzleClient } from '@repo/db';
import { LimitKeyEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { assertPhotoRoom } from '../media/assert-photo-room';
import { lockPhotoListing, readPhotoUnitGroupId } from './photo-owner';
import { lockUnitGroup } from './unit-listing-lock';

/**
 * Takes the listing and the group, in that order, and refuses restoring a photo into a full group.
 * Under the locks it reads the photo again: one that somebody else restored meanwhile is refused
 * like any visible photo, so it is neither moved nor written twice.
 *
 * @param input.accommodationId - The listing of the photo
 * @param input.mediaId - The photo
 * @param input.unitGroupId - Its group, as read before the locks
 * @param input.maxPhotos - The `max_photos_per_unit` of the listing's owner
 * @param input.tx - The transaction of the restore
 * @throws {ServiceError} `NOT_FOUND` when the group is gone or the photo moved meanwhile;
 *   `VALIDATION_ERROR` when it is no longer archived; `LIMIT_REACHED` when the group is full
 */
export async function lockRestorableUnitGroupPhoto({
    accommodationId,
    mediaId,
    unitGroupId,
    maxPhotos,
    tx
}: {
    readonly accommodationId: string;
    readonly mediaId: string;
    readonly unitGroupId: string;
    readonly maxPhotos: number;
    readonly tx: DrizzleClient;
}): Promise<void> {
    await lockPhotoListing({ accommodationId, tx });
    await lockUnitGroup({ accommodationId, groupId: unitGroupId, tx });
    // Read again: a restore or a removal of the same photo may have committed meanwhile.
    const saved = await accommodationMediaModel.findById(mediaId, tx);
    if (!saved || saved.deletedAt || readPhotoUnitGroupId({ photo: saved }) !== unitGroupId) {
        throw entityNotFoundError({ entityName: 'accommodationMedia' });
    }
    if (saved.state !== 'archived') {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Photo is not archived');
    }
    const { total } = await accommodationMediaModel.findByAccommodation({
        accommodationId,
        owner: { unitGroupId },
        state: 'visible',
        pageSize: 1,
        tx
    });
    assertPhotoRoom({
        limitKey: LimitKeyEnum.MAX_PHOTOS_PER_UNIT,
        used: total,
        max: maxPhotos
    });
}
