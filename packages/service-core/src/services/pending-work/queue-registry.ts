import { communityPendingQueues } from './providers/community.js';
import { contentPendingQueues } from './providers/content.js';
import { integrationPendingQueue } from './providers/integrations.js';
import { allianceLeadPendingQueue } from './providers/leads.js';
import { reconciliationPendingQueue } from './providers/reconciliation.js';
import { refundPendingQueues } from './providers/refunds.js';
import { whatsappPendingQueue } from './providers/whatsapp.js';
import type { PendingQueueProvider } from './queue-provider.js';

/** Independently authorized and executed pending-work providers. */
export const pendingQueueRegistry: readonly PendingQueueProvider[] = [
    ...contentPendingQueues,
    reconciliationPendingQueue,
    ...refundPendingQueues,
    allianceLeadPendingQueue,
    whatsappPendingQueue,
    integrationPendingQueue,
    ...communityPendingQueues
];
