import { and, count, destinations, eq, events, getDb, isNull, posts, sql } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

const readContent = async (table: typeof destinations | typeof posts | typeof events) => {
    const [row] = await getDb()
        .select({
            count: count(),
            oldestAt: sql<Date | null>`min(${table.createdAt})`.mapWith(table.createdAt)
        })
        .from(table)
        .where(and(eq(table.moderationState, 'PENDING'), isNull(table.deletedAt)));
    return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
};

/** Pending, non-deleted content queues with independent permission gates. */
export const contentPendingQueues: readonly PendingQueueProvider[] = [
    {
        key: 'destinationModeration',
        requiredPermissions: [
            PermissionEnum.DESTINATION_VIEW_ALL,
            PermissionEnum.DESTINATION_MODERATION_CHANGE
        ],
        read: () => readContent(destinations)
    },
    {
        key: 'postModeration',
        requiredPermissions: [PermissionEnum.POST_VIEW_ALL, PermissionEnum.POST_MODERATION_CHANGE],
        read: () => readContent(posts)
    },
    {
        key: 'eventModeration',
        requiredPermissions: [
            PermissionEnum.EVENT_VIEW_ALL,
            PermissionEnum.EVENT_MODERATION_CHANGE
        ],
        read: () => readContent(events)
    }
];
