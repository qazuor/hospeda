import type { PendingQueueKey, PermissionEnum } from '@repo/schemas';
import type { Actor } from '../../types/index.js';

/** Read port for one independently authorized pending-work queue. */
export type PendingQueueProvider = {
    readonly key: PendingQueueKey;
    readonly requiredPermissions: readonly PermissionEnum[];
    read(input: {
        readonly now: Date;
        readonly actor: Actor;
    }): Promise<{ count: number; oldestAt: Date | null }>;
};
