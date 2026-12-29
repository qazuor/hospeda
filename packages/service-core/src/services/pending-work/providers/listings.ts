import {
    countLocationDuplicateGroups,
    FIX_REQUEST_LIST_VERTICALS,
    listingLocationExceptionModel,
    summarizeReportedFixRequests
} from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Listing queues whose destinations display the entire actionable set. */
export const listingPendingQueues: readonly PendingQueueProvider[] = [
    {
        key: 'fixRequests',
        requiredPermissions: [PermissionEnum.LISTING_MODERATE],
        read: () => summarizeReportedFixRequests(FIX_REQUEST_LIST_VERTICALS)
    },
    {
        key: 'locationDuplicates',
        requiredPermissions: [PermissionEnum.LISTING_LOCATION_EXCEPTION_MANAGE],
        async read() {
            return { count: await countLocationDuplicateGroups(), oldestAt: null };
        }
    },
    {
        key: 'accommodationLocationExceptions',
        requiredPermissions: [PermissionEnum.LISTING_LOCATION_EXCEPTION_MANAGE],
        read: () =>
            listingLocationExceptionModel.summarizePendingRequests({
                vertical: VerticalEnum.ACCOMMODATION
            })
    },
    {
        key: 'venueLocationExceptions',
        requiredPermissions: [PermissionEnum.LISTING_LOCATION_EXCEPTION_MANAGE],
        read: () =>
            listingLocationExceptionModel.summarizePendingRequests({ vertical: VerticalEnum.VENUE })
    }
];
