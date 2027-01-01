import { AccommodationCalendarSyncModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Counts actionable connections; a database error is handled by the pending-work reader. */
export const calendarErrorsPendingQueue: PendingQueueProvider = {
    key: 'calendarErrors',
    requiredPermissions: [PermissionEnum.ACCOMMODATION_UPDATE_ANY],
    read: () => new AccommodationCalendarSyncModel().countActiveErrors()
};
