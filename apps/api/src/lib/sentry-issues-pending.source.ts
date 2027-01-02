import { PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '@repo/service-core';
import { getClock } from '../utils/clock';
import { readCachedSentryIssues } from './sentry-issues-cache';

/** Reads the same recent issues snapshot used by the linked Errors screen. */
export const sentryIssuesPendingQueue: PendingQueueProvider = {
    key: 'sentryIssues',
    requiredPermissions: [PermissionEnum.SYSTEM_MAINTENANCE_MODE],
    async read() {
        const snapshot = await readCachedSentryIssues(getClock().clock);
        if (snapshot.state !== 'ok') throw new Error('Sentry issues unavailable');
        const oldest = snapshot.issues.at(-1);
        return {
            count: snapshot.issues.length,
            oldestAt: oldest ? new Date(oldest.lastSeen) : null
        };
    }
};
