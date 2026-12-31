import {
    accommodationVideoAssetModel,
    experienceVideoAssetModel,
    readPendingListingPhotoStats,
    venueVideoAssetModel
} from '@repo/db';
import { ListingPhotoVerticalSchema, PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

async function readVideos() {
    const queues = await Promise.all([
        accommodationVideoAssetModel.readPendingReviewStats({}),
        venueVideoAssetModel.readPendingReviewStats({}),
        experienceVideoAssetModel.readPendingReviewStats({})
    ]);
    return queues.reduce<{ count: number; oldestAt: Date | null }>(
        (stats, queue) => ({
            count: stats.count + queue.count,
            oldestAt:
                queue.oldestAt && (!stats.oldestAt || queue.oldestAt < stats.oldestAt)
                    ? queue.oldestAt
                    : stats.oldestAt
        }),
        { count: 0, oldestAt: null }
    );
}

/** Pending photos and hosted videos across the three listing verticals. */
export const mediaPendingQueues: readonly PendingQueueProvider[] = [
    {
        key: 'photos',
        requiredPermissions: [PermissionEnum.LISTING_MODERATE],
        read: () => readPendingListingPhotoStats({ verticals: ListingPhotoVerticalSchema.options })
    },
    {
        key: 'videos',
        requiredPermissions: [PermissionEnum.LISTING_MODERATE],
        read: readVideos
    }
];
