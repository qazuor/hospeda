/**
 * HOS-2780 PR 5 (spec 7.11): the audit record of a backfill run, shared by the admin
 * route and the `pnpm integrations:backfill` script. It carries counts per type and
 * untranslatable rows per table, never row ids; a failed run carries the error class
 * and code, never the message.
 */
import type { IntegrationBackfillReport } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/audit-logger')>()),
    auditLog: vi.fn()
}));

import {
    auditIntegrationBackfill,
    summarizeIntegrationBackfillError,
    summarizeIntegrationBackfillReport
} from '../../../src/services/integration/integration-backfill-audit';
import { AuditEventType, auditLog } from '../../../src/utils/audit-logger';

const ROW_ID = '0b9a5c38-6a53-4a3f-9c55-3c2a8d1e4f70';

const REPORT: IntegrationBackfillReport = {
    clientId: '7f1c1b8e-4c4f-4b55-9a3a-1d2b3c4d5e6f',
    dryRun: false,
    facts: 5,
    inserted: 3,
    skipped: 1,
    quarantined: 1,
    deferred: 2,
    byType: [{ type: 'user.created', inserted: 3, skipped: 1 }],
    failures: [
        { table: 'subscription', rowId: ROW_ID, reason: 'A:B' },
        { table: 'subscription', rowId: ROW_ID, reason: 'A:B' },
        { table: 'refund', rowId: ROW_ID, reason: 'C' }
    ]
};

beforeEach(() => {
    vi.mocked(auditLog).mockClear();
});

describe('integration backfill audit', () => {
    it('summarizes a report as counts, without row ids', () => {
        // Act
        const result = summarizeIntegrationBackfillReport({ report: REPORT, runId: 'run-1' });

        // Assert
        expect(result).toEqual({
            outcome: 'completed',
            runId: 'run-1',
            clientId: REPORT.clientId,
            dryRun: false,
            inserted: 3,
            skipped: 1,
            quarantined: 1,
            deferred: 2,
            byType: REPORT.byType,
            failuresByTable: { subscription: 2, refund: 1 }
        });
        expect(JSON.stringify(result)).not.toContain(ROW_ID);
    });

    it('summarizes a failure by class and code, never the message', () => {
        // Act
        const result = summarizeIntegrationBackfillError({
            error: Object.assign(new TypeError('row value leaked'), { code: '23505' })
        });

        // Assert
        expect(result).toEqual({ outcome: 'failed', errorClass: 'TypeError', errorCode: '23505' });
    });

    it('writes one route-mutation audit entry carrying the result', () => {
        // Act
        auditIntegrationBackfill({
            actorId: 'actor-1',
            actorRole: 'SYSTEM',
            method: 'SCRIPT',
            path: 'pnpm integrations:backfill',
            statusCode: 200,
            target: { clientSlug: 'crm' },
            fieldNames: ['client', 'dryRun'],
            result: summarizeIntegrationBackfillReport({ report: REPORT })
        });

        // Assert
        expect(auditLog).toHaveBeenCalledTimes(1);
        expect(vi.mocked(auditLog).mock.calls[0]?.[0]).toMatchObject({
            auditEvent: AuditEventType.ROUTE_MUTATION,
            method: 'SCRIPT',
            statusCode: 200,
            target: { clientSlug: 'crm' },
            fieldNames: ['client', 'dryRun'],
            result: { outcome: 'completed', inserted: 3, failuresByTable: { subscription: 2 } }
        });
    });
});
