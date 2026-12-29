import { PermissionEnum } from '@repo/schemas';
import { summarizeProposedRefunds } from '../../billing/refund/list-proposed-refunds.service.js';
import { summarizeStuckRefunds } from '../../billing/refund/list-stuck-refunds.service.js';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Distinct refund queues, each read independently. */
export const refundPendingQueues: readonly PendingQueueProvider[] = [
    {
        key: 'proposedRefunds',
        requiredPermissions: [PermissionEnum.BILLING_REFUND],
        read: summarizeProposedRefunds
    },
    {
        key: 'stuckRefunds',
        requiredPermissions: [PermissionEnum.BILLING_REFUND],
        read: summarizeStuckRefunds
    }
];
