import {
    and,
    conversations,
    count,
    cronRuns,
    desc,
    eq,
    getDb,
    inArray,
    isNull,
    sql
} from '@repo/db';
import { ConversationStatusEnum, isFailedCronRun, PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Unanswered guest conversations visible to an operator with global access. */
export const conversationPendingQueue: PendingQueueProvider = {
    key: 'conversations',
    requiredPermissions: [PermissionEnum.CONVERSATION_VIEW_ALL],
    async read() {
        const [row] = await getDb()
            .select({
                count: count(),
                oldestAt:
                    sql<Date | null>`min(coalesce(${conversations.lastGuestMessageAt}, ${conversations.createdAt}))`.mapWith(
                        conversations.createdAt
                    )
            })
            .from(conversations)
            .where(
                and(
                    eq(conversations.status, ConversationStatusEnum.PENDING_OWNER),
                    isNull(conversations.deletedAt)
                )
            );
        return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
    }
};

/** Failed jobs still present in the current runtime manifest. */
export function failedJobsPendingQueue(jobNames: readonly string[]): PendingQueueProvider {
    return {
        key: 'failedJobs',
        requiredPermissions: [PermissionEnum.SYSTEM_MAINTENANCE_MODE],
        async read() {
            if (jobNames.length === 0) return { count: 0, oldestAt: null };
            const rows = await getDb()
                .selectDistinctOn([cronRuns.jobName], {
                    status: cronRuns.status,
                    lastGoodAt:
                        sql<Date | null>`max(${cronRuns.startedAt}) filter (where ${cronRuns.status} = 'success') over (partition by ${cronRuns.jobName})`.mapWith(
                            cronRuns.startedAt
                        ),
                    firstAt:
                        sql<Date>`min(${cronRuns.startedAt}) over (partition by ${cronRuns.jobName})`.mapWith(
                            cronRuns.startedAt
                        )
                })
                .from(cronRuns)
                .where(inArray(cronRuns.jobName, jobNames))
                .orderBy(cronRuns.jobName, desc(cronRuns.startedAt), desc(cronRuns.id));
            const failed = rows.filter(({ status }) => isFailedCronRun(status));
            const oldestAt = failed.reduce<Date | null>((oldest, row) => {
                const since = row.lastGoodAt ?? row.firstAt;
                return oldest === null || since < oldest ? since : oldest;
            }, null);
            return { count: failed.length, oldestAt };
        }
    };
}
