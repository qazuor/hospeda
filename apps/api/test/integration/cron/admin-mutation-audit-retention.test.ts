/**
 * HOS-3789 / AC-F7b-4.7 over real rows: the retention of the admin change register deletes the
 * `admin.mutation` rows older than 12 months and not one row of any other family.
 */
import { auditLogEntries, getDb } from '@repo/db';
import { AuditEventType } from '@repo/logger';
import { ADMIN_MUTATION_PURGE_BATCH_SIZE } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminMutationAuditRetentionJob } from '../../../src/cron/jobs';
import type { CronJobContext } from '../../../src/cron/types';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

const NOW = new Date('2026-12-27T07:40:00.000Z');
const CUTOFF = new Date('2025-12-27T07:40:00.000Z');
const LONG_AGO = new Date('2020-01-01T00:00:00.000Z');
const { ADMIN_MUTATION } = AuditEventType;
const OTHER_FAMILIES = Object.values(AuditEventType).filter((type) => type !== ADMIN_MUTATION);

const seed = async ({
    eventType,
    loggedAt = LONG_AGO,
    logType = 'audit',
    copies = 1
}: {
    readonly eventType: string;
    readonly loggedAt?: Date;
    readonly logType?: string;
    readonly copies?: number;
}) =>
    getDb()
        .insert(auditLogEntries)
        .values(
            Array.from({ length: copies }, () => ({
                logType,
                eventType,
                severity: 'info',
                message: eventType,
                loggedAt
            }))
        );

const run = async (overrides: Partial<CronJobContext> = {}) =>
    adminMutationAuditRetentionJob.handler({
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: NOW,
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...overrides
    });

const remaining = async () => getDb().select().from(auditLogEntries);

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => testDb.clean());
afterAll(async () => testDb.teardown());

describe('admin-mutation-audit-retention, real rows', () => {
    it('keeps every other family however old, under any log type', async () => {
        // Arrange
        expect(OTHER_FAMILIES.length).toBeGreaterThan(5);
        for (const eventType of [...OTHER_FAMILIES, 'some.future.event']) {
            for (const logType of ['audit', 'security', 'account']) {
                await seed({ eventType, logType });
            }
        }
        await seed({ eventType: ADMIN_MUTATION, copies: 3 });
        const kept = (await remaining()).filter((row) => row.eventType !== ADMIN_MUTATION);

        // Act
        const result = await run();

        // Assert
        expect(result).toMatchObject({ success: true, processed: 3 });
        const rows = await remaining();
        expect(rows.map((row) => row.id).sort()).toEqual(kept.map((row) => row.id).sort());
    });

    it('keeps the changes of the last 12 months, the limit included', async () => {
        await seed({ eventType: ADMIN_MUTATION, loggedAt: new Date(CUTOFF.getTime() - 1) });
        await seed({ eventType: ADMIN_MUTATION, loggedAt: CUTOFF });
        await seed({ eventType: ADMIN_MUTATION, loggedAt: NOW });

        expect((await run()).processed).toBe(1);

        const times = (await remaining()).map((row) => row.loggedAt.getTime());
        expect(times.sort((a, b) => a - b)).toEqual([CUTOFF.getTime(), NOW.getTime()]);
    });

    it('a dry run counts and deletes nothing', async () => {
        await seed({ eventType: ADMIN_MUTATION, copies: 2 });
        await seed({ eventType: AuditEventType.BILLING_MUTATION });

        const result = await run({ dryRun: true });

        expect(result).toMatchObject({ processed: 0, details: { wouldDelete: 2, deleted: 0 } });
        expect(await remaining()).toHaveLength(3);
    });

    it('goes on batch after batch until nothing old is left', async () => {
        await seed({ eventType: ADMIN_MUTATION, copies: ADMIN_MUTATION_PURGE_BATCH_SIZE + 5 });

        const result = await run();

        expect(result.processed).toBe(ADMIN_MUTATION_PURGE_BATCH_SIZE + 5);
        expect(await remaining()).toHaveLength(0);
    });

    it('deletes nothing once the run is aborted or past its deadline', async () => {
        await seed({ eventType: ADMIN_MUTATION, copies: 2 });

        const aborted = await run({ signal: AbortSignal.abort() });
        const late = await run({ deadlineAt: new Date(Date.now() - 1) });

        expect([aborted.details, late.details]).toMatchObject([
            { deleted: 0, stoppedEarly: true },
            { deleted: 0, stoppedEarly: true }
        ]);
        expect(await remaining()).toHaveLength(2);
    });
});
