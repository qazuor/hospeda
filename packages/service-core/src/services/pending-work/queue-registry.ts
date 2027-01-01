import { calendarErrorsPendingQueue } from './providers/calendar-errors.js';
import { communityPendingQueues } from './providers/community.js';
import { contentPendingQueues } from './providers/content.js';
import { integrationPendingQueue } from './providers/integrations.js';
import { allianceLeadPendingQueue } from './providers/leads.js';
import { listingPendingQueues } from './providers/listings.js';
import { mediaPendingQueues } from './providers/media.js';
import { conversationPendingQueue, failedJobsPendingQueue } from './providers/operations.js';
import { outgoingMailFailedPendingQueue } from './providers/outgoing-mail.js';
import { reconciliationPendingQueue } from './providers/reconciliation.js';
import { refundPendingQueues } from './providers/refunds.js';
import { reviewPendingQueues } from './providers/reviews.js';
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
    calendarErrorsPendingQueue,
    outgoingMailFailedPendingQueue,
    ...communityPendingQueues,
    conversationPendingQueue,
    ...listingPendingQueues,
    ...mediaPendingQueues,
    ...reviewPendingQueues
];

/** Adds the queue whose membership comes from the API's runtime cron registry. */
export function pendingQueueRegistryWithCron(
    jobNames: readonly string[]
): readonly PendingQueueProvider[] {
    return [...pendingQueueRegistry, failedJobsPendingQueue(jobNames)];
}
