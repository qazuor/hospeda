import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { sweep, closeCancelled, clock, provider } = vi.hoisted(() => ({
    sweep: vi.fn(),
    closeCancelled: vi.fn(),
    clock: { now: vi.fn(() => new Date()) },
    provider: { searchAuthorizations: vi.fn() }
}));
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    runCreationsSweep: sweep,
    closeProviderCancelledAttempts: closeCancelled
}));
vi.mock('../../src/utils/clock.js', () => ({ getClock: () => ({ clock }) }));
vi.mock('../../src/utils/payment-provider.js', () => ({ getPaymentProvider: () => provider }));
vi.mock('../../src/utils/env.js', () => ({
    env: { HOSPEDA_SITE_URL: 'https://site.example.test' }
}));

import { billingCreationsSweepJob } from '../../src/cron/jobs/billing-creations-sweep.job';

function context(dryRun = false): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date(),
        runId: 'run',
        correlationId: 'corr',
        dryRun
    };
}
describe('billing creations sweep cron', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        closeCancelled.mockResolvedValue({
            rowsRead: 0,
            closed: 0,
            stoppedOnBudget: false,
            failures: []
        });
    });
    it('declares its schedule', () =>
        expect(billingCreationsSweepJob).toMatchObject({
            name: 'billing-creations-sweep',
            schedule: '1-59/5 * * * *',
            enabled: true,
            timeoutMs: 120_000
        }));
    it('injects ports and maps the summary', async () => {
        sweep.mockResolvedValue({
            rowsExamined: 4,
            rowsFailed: 1,
            failures: [{ subscriptionId: 'x', message: 'bad' }],
            startedAt: new Date(),
            finishedAt: new Date(),
            linked: 1,
            duplicatesCancelled: 2
        });
        const result = await billingCreationsSweepJob.handler(context());
        expect(sweep).toHaveBeenCalledWith(
            { correlationId: 'corr' },
            { provider, clock, returnUrl: 'https://site.example.test' }
        );
        expect(result).toMatchObject({ success: false, processed: 4, errors: 1 });
        expect(result.details).toHaveProperty('failedSubscriptionIds', ['x']);
        expect(result.details).not.toHaveProperty('failures');
    });
    it('HOS-1999 AC-16: a budget stop with failed rows is not green', async () => {
        sweep.mockResolvedValue({
            rowsExamined: 3,
            rowsFailed: 1,
            stoppedOnBudget: true,
            failures: [{ subscriptionId: 'x', message: 'bad' }],
            startedAt: new Date(),
            finishedAt: new Date()
        });
        expect(await billingCreationsSweepJob.handler(context())).toMatchObject({
            success: false,
            errors: 1,
            details: { stoppedOnBudget: true }
        });
    });
    it('HOS-1999 AC-16: a clean budget stop stays green', async () => {
        sweep.mockResolvedValue({
            rowsExamined: 3,
            rowsFailed: 0,
            stoppedOnBudget: true,
            failures: [],
            startedAt: new Date(),
            finishedAt: new Date()
        });
        expect(await billingCreationsSweepJob.handler(context())).toMatchObject({
            success: true,
            details: { stoppedOnBudget: true }
        });
    });
    it('HOS-4525: closes provider-cancelled attempts after the sweep and reports its failures', async () => {
        const signal = new AbortController().signal;
        closeCancelled.mockResolvedValue({
            rowsRead: 3,
            closed: 1,
            stoppedOnBudget: false,
            failures: [{ subscriptionId: 'y', message: 'provider down' }]
        });
        sweep.mockResolvedValue({
            rowsExamined: 3,
            rowsFailed: 0,
            failures: [],
            startedAt: new Date(),
            finishedAt: new Date()
        });
        const result = await billingCreationsSweepJob.handler({ ...context(), signal });
        expect(closeCancelled).toHaveBeenCalledWith(
            { signal },
            expect.objectContaining({
                provider,
                clock,
                retainedPayments: expect.objectContaining({
                    coverageNotices: expect.anything(),
                    complements: expect.anything(),
                    scheduledChangeApplier: expect.anything()
                })
            })
        );
        expect(sweep.mock.invocationCallOrder[0]).toBeLessThan(
            closeCancelled.mock.invocationCallOrder[0] ?? 0
        );
        expect(result).toMatchObject({
            success: false,
            errors: 1,
            details: { providerCancelled: { closed: 1, failedSubscriptionIds: ['y'] } }
        });
    });
    it('HOS-4525: one step throwing never skips the other', async () => {
        const summary = {
            rowsExamined: 2,
            rowsFailed: 0,
            failures: [],
            startedAt: new Date(),
            finishedAt: new Date()
        };
        sweep.mockResolvedValue(summary);
        closeCancelled.mockRejectedValueOnce(new Error('page query failed'));
        expect(await billingCreationsSweepJob.handler(context())).toMatchObject({
            success: false,
            processed: 2,
            errors: 1,
            message: expect.stringContaining('page query failed')
        });
        sweep.mockRejectedValueOnce(new Error('sweep failed'));
        closeCancelled.mockClear();
        expect(await billingCreationsSweepJob.handler(context())).toMatchObject({ errors: 1 });
        expect(closeCancelled).toHaveBeenCalledOnce();
    });
    it('supports dry run and translates thrown errors', async () => {
        expect(await billingCreationsSweepJob.handler(context(true))).toMatchObject({
            success: true,
            details: { dryRun: true }
        });
        sweep.mockRejectedValue(new Error('sweep failed'));
        expect(await billingCreationsSweepJob.handler(context())).toMatchObject({
            success: false,
            errors: 1,
            message: expect.stringContaining('sweep failed')
        });
    });
});
