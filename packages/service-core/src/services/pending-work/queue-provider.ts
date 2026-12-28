import type { PendingQueueKey, PermissionEnum } from '@repo/schemas';

/** Read port for one independently authorized pending-work queue. */
export type PendingQueueProvider = {
    readonly key: PendingQueueKey;
    readonly requiredPermissions: readonly PermissionEnum[];
    read(input: { readonly now: Date }): Promise<{ count: number; oldestAt: Date | null }>;
};
