import { contentPendingQueues } from './providers/content.js';
import type { PendingQueueProvider } from './queue-provider.js';

/** Ordered registry; actual data sources are registered by subsequent changes. */
export const pendingQueueRegistry: readonly PendingQueueProvider[] = [...contentPendingQueues];
