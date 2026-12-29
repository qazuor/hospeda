import { count, eq, getDb, integrationDeliveries, sql } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import type { PendingQueueProvider } from '../queue-provider.js';

/** Deliveries that exhausted retries, regardless of client. */
export const integrationPendingQueue: PendingQueueProvider = {
    key: 'failedIntegrations',
    requiredPermissions: [
        PermissionEnum.INTEGRATION_CLIENT_VIEW,
        PermissionEnum.INTEGRATION_CLIENT_MANAGE
    ],
    async read() {
        const table = integrationDeliveries;
        const [row] = await getDb()
            .select({
                count: count(),
                // Recording an attempt outcome sets updatedAt; dead rows are no longer claimed.
                oldestAt: sql<Date | null>`min(${table.updatedAt})`.mapWith(table.updatedAt)
            })
            .from(table)
            .where(eq(table.status, 'dead'));
        return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
    }
};
