import { PermissionEnum } from '@repo/schemas';
import { summarizeActionableReconciliationMarks } from '../../billing/reconciliation/actionable-marks.js';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Open marks visible to operators who can inspect and lift them. */
export const reconciliationPendingQueue: PendingQueueProvider = {
    key: 'reconciliationMarks',
    requiredPermissions: [
        PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
        PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK
    ],
    read: summarizeActionableReconciliationMarks
};
