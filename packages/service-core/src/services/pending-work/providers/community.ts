import {
    and,
    count,
    entityComments,
    eq,
    getDb,
    isNull,
    partnerApplications,
    partners,
    sql
} from '@repo/db';
import { PartnerContentReviewStateEnum, PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

async function readComments(entityType: 'POST' | 'EVENT') {
    const table = entityComments;
    const [row] = await getDb()
        .select({
            count: count(),
            oldestAt: sql<Date | null>`min(${table.createdAt})`.mapWith(table.createdAt)
        })
        .from(table)
        .where(
            and(
                eq(table.entityType, entityType),
                eq(table.moderationState, 'PENDING'),
                isNull(table.deletedAt)
            )
        );
    return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
}

/** Comment moderation, partner applications and partner content awaiting action. */
export const communityPendingQueues: readonly PendingQueueProvider[] = [
    {
        key: 'postComments',
        requiredPermissions: [
            PermissionEnum.POST_COMMENT_VIEW,
            PermissionEnum.POST_COMMENT_MODERATE
        ],
        read: () => readComments('POST')
    },
    {
        key: 'eventComments',
        requiredPermissions: [
            PermissionEnum.EVENT_COMMENT_VIEW,
            PermissionEnum.EVENT_COMMENT_MODERATE
        ],
        read: () => readComments('EVENT')
    },
    {
        key: 'partnerApplications',
        requiredPermissions: [PermissionEnum.PARTNER_RESOLVE_APPLICATION],
        async read() {
            const table = partnerApplications;
            const [row] = await getDb()
                .select({
                    count: count(),
                    oldestAt: sql<Date | null>`min(${table.createdAt})`.mapWith(table.createdAt)
                })
                .from(table)
                .where(eq(table.status, 'PENDING'));
            return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
        }
    },
    {
        key: 'partnerContent',
        requiredPermissions: [PermissionEnum.PARTNER_MANAGE],
        async read() {
            const table = partners;
            const [row] = await getDb()
                .select({
                    count: count(),
                    oldestAt: sql<Date | null>`min(${table.updatedAt})`.mapWith(table.updatedAt)
                })
                .from(table)
                .where(
                    and(
                        eq(table.contentReviewState, PartnerContentReviewStateEnum.PENDING),
                        isNull(table.deletedAt)
                    )
                );
            return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
        }
    }
];
