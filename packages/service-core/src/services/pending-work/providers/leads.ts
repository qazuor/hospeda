import { allianceLeads, and, count, getDb, inArray, isNull, sql } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Unresolved leads available to operators who can handle them. */
export const allianceLeadPendingQueue: PendingQueueProvider = {
    key: 'allianceLeads',
    requiredPermissions: [
        PermissionEnum.ALLIANCE_LEAD_VIEW_ALL,
        PermissionEnum.ALLIANCE_LEAD_MANAGE
    ],
    async read() {
        const [row] = await getDb()
            .select({
                count: count(),
                oldestAt: sql<Date | null>`min(${allianceLeads.createdAt})`.mapWith(
                    allianceLeads.createdAt
                )
            })
            .from(allianceLeads)
            .where(
                and(
                    isNull(allianceLeads.deletedAt),
                    inArray(allianceLeads.status, ['pending', 'reviewing'])
                )
            );
        return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
    }
};
