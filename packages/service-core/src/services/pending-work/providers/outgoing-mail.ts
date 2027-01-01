import { outgoingMailModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Unresolved failures from the last seven days of the outgoing mail queue. */
export const outgoingMailFailedPendingQueue: PendingQueueProvider = {
    key: 'outgoingMailFailed',
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_VIEW],
    read: ({ now }) => outgoingMailModel.countPendingFailures(now)
};
