/**
 * Deletes from storage the photos a destination edit took out.
 *
 * The admin gallery asks to delete the file when the photo is removed from the form,
 * before the form is saved. While the stored destination still shows the photo that
 * request answers 409 `MEDIA_IN_USE` and the file stays, so the save finishes the job.
 *
 * @module utils/media/removed-destination-photos
 */

import type { Media } from '@repo/schemas';
import { deleteUnusedMediaFile, resolveDeletablePublicId } from '@repo/service-core';
import { getMediaProvider } from '../../services/media';
import { buildEntityFolder } from '../../services/media/upload-helpers';
import { apiLogger } from '../logger';

/** Public ids of a destination's photos that live in its own storage folder. */
function ownPublicIds(input: {
    readonly destinationId: string;
    readonly media: Media | null | undefined;
}): readonly string[] {
    const { destinationId, media } = input;
    const folder = `${buildEntityFolder('destination', destinationId)}/`;
    return [media?.featuredImage, ...(media?.gallery ?? [])]
        .map((image) => (image ? resolveDeletablePublicId(image) : null))
        .filter((publicId): publicId is string => publicId?.startsWith(folder) === true);
}

/**
 * Best effort, after the edit is committed: a storage failure leaves an orphan file
 * and never fails the save.
 *
 * @param input.destinationId - The edited destination.
 * @param input.before - Its media before the edit.
 * @param input.after - Its media after the edit.
 */
export async function deleteRemovedDestinationPhotos(input: {
    readonly destinationId: string;
    readonly before: Media | null | undefined;
    readonly after: Media | null | undefined;
}): Promise<void> {
    const { destinationId, before, after } = input;
    const provider = getMediaProvider();
    if (!provider) return;
    const kept = new Set(ownPublicIds({ destinationId, media: after }));
    const removed = new Set(
        ownPublicIds({ destinationId, media: before }).filter((publicId) => !kept.has(publicId))
    );
    for (const publicId of removed) {
        try {
            await deleteUnusedMediaFile({ provider, publicId });
        } catch (error) {
            apiLogger.warn(
                { error, destinationId, publicId },
                'Removed destination photo could not be deleted from storage'
            );
        }
    }
}
