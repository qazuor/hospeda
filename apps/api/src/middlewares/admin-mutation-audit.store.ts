/**
 * Writes one admin change to `audit_log_entries` (HOS-3792).
 *
 * Its own module so that route suites, which have no database, can replace the write alone
 * (`test/setup.ts`).
 *
 * @module middlewares/admin-mutation-audit.store
 */

import { AuditEventType } from '@repo/logger';
import type { AuditLogEntryService } from '@repo/service-core';
import { apiLogger } from '../utils/logger';

/** One change made from the panel. There is no room for a value, old or new, on purpose. */
export interface AdminMutationRecord {
    /** The person of the session. */
    readonly actorId: string | null;
    readonly entity: string;
    readonly action: string;
    readonly targetId: string | null;
    /** Names of the fields sent. */
    readonly changedFields: readonly string[];
    readonly method: string;
    /** Pattern of the route, never the real address. */
    readonly routePath: string;
    /** Status answered; `null` on the intent row, written before the change runs. */
    readonly statusCode: number | null;
    /** On the result row, the id of its intent row. */
    readonly intentId?: string;
    readonly revokedCount?: number;
}

let service: Promise<AuditLogEntryService> | null = null;

/** Lazy so that importing the app does not build a DB-bound service. */
const getService = (): Promise<AuditLogEntryService> => {
    service ??= import('@repo/service-core').then(
        ({ AuditLogEntryService: Service }) => new Service({ logger: apiLogger })
    );
    return service;
};

/**
 * Records one change and waits for the insert, on its own connection: never inside a
 * transaction of the route.
 *
 * @param record - The change.
 * @returns The id of the row.
 * @throws The driver error. The caller decides what an unrecorded change means.
 */
export const recordAdminMutation = async (
    record: AdminMutationRecord
): Promise<{ readonly id: string }> => {
    const { id } = await (await getService()).recordEntry({
        data: {
            logType: 'audit',
            eventType:
                record.revokedCount === undefined
                    ? AuditEventType.ADMIN_MUTATION
                    : AuditEventType.AUTH_OTHER_SESSIONS_REVOKED,
            severity: 'info',
            actorId: record.actorId,
            entity: record.entity,
            action: record.action,
            targetId: record.targetId,
            changedFields: [...record.changedFields],
            method: record.method,
            path: record.routePath,
            statusCode: record.statusCode,
            intentId: record.intentId ?? null,
            ...(record.revokedCount === undefined
                ? {}
                : { data: { revokedCount: record.revokedCount } }),
            message: `${record.method} ${record.routePath}`,
            loggedAt: new Date()
        }
    });
    return { id };
};
