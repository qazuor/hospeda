import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types.js';

const { mockRun, mockClock } = vi.hoisted(() => ({
    mockRun: vi.fn(),
    mockClock: { now: vi.fn(() => new Date('2031-12-04T13:00:00.000Z')) }
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    runAgreementConsistencyCheck: mockRun
}));
vi.mock('../../src/utils/clock.js', () => ({ getClock: () => ({ clock: mockClock }) }));

import { billingAgreementConsistencyCheckJob } from '../../src/cron/jobs/billing-agreement-consistency-check.job.js';
import { cronJobs } from '../../src/cron/registry.js';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest.js';

const context = (dryRun = false): CronJobContext => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: new Date('2031-12-04T12:00:00.000Z'),
    runId: 'run-hos-3601',
    correlationId: '00000000-0000-4000-8000-000000003601',
    dryRun
});

function summary(overrides: Record<string, unknown> = {}) {
    return {
        dryRun: false,
        misalignedChildren: { subscriptionIds: ['child-a'], failedPayerIds: [] },
        orphanedChildren: { subscriptionIds: ['child-b', 'child-c'], failedPayerIds: [] },
        ...overrides
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    mockRun.mockResolvedValue(summary());
});

describe('HOS-3601 billing-agreement-consistency-check cron', () => {
    it('registers an enabled non-exclusive hourly job on minute 38', () => {
        expect(billingAgreementConsistencyCheckJob).toMatchObject({
            name: 'billing-agreement-consistency-check',
            schedule: '38 * * * *',
            exclusive: false,
            enabled: true,
            timeoutMs: 120_000
        });
        expect(
            cronJobs.filter(({ name }) => name === 'billing-agreement-consistency-check')
        ).toHaveLength(1);
        expect(
            CRON_SCHEDULES.find(({ name }) => name === 'billing-agreement-consistency-check')
        ).toEqual({
            name: 'billing-agreement-consistency-check',
            displayName: 'Control de consistencia de acuerdos',
            category: 'billing',
            schedule: '38 * * * *',
            description:
                'Compare agreement children with their payer, promote or mark stale APPLYING versions, and mark add-ons on agreement verticals (HOS-2211).'
        });
    });

    it('passes dryRun through and reports nothing acted on', async () => {
        const result = await billingAgreementConsistencyCheckJob.handler(context(true));
        expect(mockRun).toHaveBeenCalledWith({ now: mockClock.now(), dryRun: true });
        expect(result).toMatchObject({
            success: true,
            processed: 3,
            errors: 0,
            details: { dryRun: true }
        });
    });

    it('summarizes the child counts of both checks', async () => {
        const result = await billingAgreementConsistencyCheckJob.handler(context());
        expect(mockRun).toHaveBeenCalledWith({ now: mockClock.now(), dryRun: false });
        expect(result).toMatchObject({
            success: true,
            processed: 3,
            errors: 0,
            details: {
                misalignedChildren: ['child-a'],
                orphanedChildren: ['child-b', 'child-c'],
                failedPayerIds: []
            }
        });
    });

    it('reports a partial failure when a payer failed', async () => {
        mockRun.mockResolvedValueOnce(
            summary({
                misalignedChildren: {
                    subscriptionIds: ['child-a'],
                    failedPayerIds: ['00000000-0000-4000-8000-0000000000ff']
                },
                orphanedChildren: { subscriptionIds: [], failedPayerIds: [] }
            })
        );
        const result = await billingAgreementConsistencyCheckJob.handler(context());
        expect(result).toMatchObject({ success: false, processed: 1, errors: 1 });
    });

    it('reports a run-level failure', async () => {
        mockRun.mockRejectedValueOnce(new Error('database down'));
        await expect(billingAgreementConsistencyCheckJob.handler(context())).resolves.toMatchObject(
            {
                success: false,
                processed: 0,
                errors: 1
            }
        );
    });
});
