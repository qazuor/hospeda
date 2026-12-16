import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types.js';

const { mockSweep, mockClock, mockProvider, mockExtendTrial, mockTrialPorts } = vi.hoisted(() => ({
    mockSweep: vi.fn(),
    mockClock: { now: vi.fn(() => new Date('2026-12-15T13:43:00.000Z')) },
    mockProvider: { pause: vi.fn() },
    mockExtendTrial: vi.fn(),
    mockTrialPorts: { unitOfWork: { runLocked: vi.fn() }, afterCommit: vi.fn(), scanner: {} }
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    sweepReferrals: mockSweep
}));
vi.mock('@repo/verticals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/verticals')>()),
    createExtendTrial: vi.fn(() => ({ extendTrial: mockExtendTrial }))
}));
vi.mock('../../src/utils/clock.js', () => ({ getClock: () => ({ clock: mockClock }) }));
vi.mock('../../src/utils/payment-provider.js', () => ({ getPaymentProvider: () => mockProvider }));
vi.mock('../../src/utils/trial/trial-machine-ports.js', () => ({
    getTrialMachinePorts: () => mockTrialPorts
}));
vi.mock('../../src/utils/listing-access/coverage-notices.js', () => ({
    getCoverageNotices: () => ({ emitCoverageChanged: vi.fn() })
}));

import { createExtendTrial } from '@repo/verticals';
import { referralQualificationSweepJob } from '../../src/cron/jobs/referral-qualification-sweep.job.js';
import { cronJobs } from '../../src/cron/registry.js';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest.js';

const context = (
    dryRun = false,
    extra: Partial<Pick<CronJobContext, 'signal' | 'deadlineAt'>> = {}
): CronJobContext => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: new Date('2026-12-15T13:43:00.000Z'),
    runId: 'run-hos-3060',
    correlationId: '00000000-0000-4000-8000-000000003060',
    dryRun,
    ...extra
});

/** The `shouldStop` the job handed to the sweep. */
function shouldStopOfLastCall(): () => boolean {
    const [input] = mockSweep.mock.calls.at(-1) ?? [];
    return (input as { shouldStop: () => boolean }).shouldStop;
}

function summary(overrides: Record<string, number> = {}) {
    return {
        qualificationsRepaired: 1,
        voidedPriorSubscriber: 0,
        voidedByRepair: 1,
        qualified: 2,
        waiting: 3,
        rewardsCreated: 2,
        overCap: 1,
        ineligible: 0,
        programDisabled: 0,
        applied: 1,
        banked: 1,
        skipped: 0,
        failed: 0,
        ...overrides
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    mockSweep.mockResolvedValue(summary());
});

describe('HOS-3060 referral-qualification-sweep cron', () => {
    it('registers an exclusive hourly slot on a free Mercado Pago minute', () => {
        // Assert
        expect(referralQualificationSweepJob).toMatchObject({
            name: 'referral-qualification-sweep',
            schedule: '43 * * * *',
            exclusive: true,
            enabled: true
        });
        expect(cronJobs.filter(({ name }) => name === 'referral-qualification-sweep')).toHaveLength(
            1
        );
        expect(
            CRON_SCHEDULES.find(({ name }) => name === 'referral-qualification-sweep')
        ).toMatchObject({ category: 'billing', schedule: '43 * * * *' });
    });

    it('does not sweep in dry run', async () => {
        // Act
        const result = await referralQualificationSweepJob.handler(context(true));

        // Assert
        expect(result).toMatchObject({ success: true, processed: 0 });
        expect(mockSweep).not.toHaveBeenCalled();
    });

    it('wires the system clock, the provider and the trial machine extension', async () => {
        // Act
        const result = await referralQualificationSweepJob.handler(context());

        // Assert
        expect(mockSweep).toHaveBeenCalledWith(
            { limit: 200, shouldStop: expect.any(Function) },
            expect.objectContaining({
                clock: mockClock,
                provider: mockProvider,
                extendTrial: mockExtendTrial
            })
        );
        expect(createExtendTrial).toHaveBeenCalledWith({
            unitOfWork: mockTrialPorts.unitOfWork,
            clock: mockClock,
            afterCommit: mockTrialPorts.afterCommit
        });
        expect(result).toMatchObject({
            success: true,
            processed: 9,
            errors: 0,
            details: expect.objectContaining({ waiting: 3, overCap: 1 })
        });
    });

    it('stops starting new items on the signal or close to the deadline (review L1)', async () => {
        // Arrange
        const controller = new AbortController();
        const far = new Date(Date.now() + 10 * 60_000);
        const near = new Date(Date.now() + 5_000);

        // Act
        await referralQualificationSweepJob.handler(context(false));
        const noBudget = shouldStopOfLastCall();
        await referralQualificationSweepJob.handler(context(false, { deadlineAt: far }));
        const farDeadline = shouldStopOfLastCall();
        await referralQualificationSweepJob.handler(context(false, { deadlineAt: near }));
        const nearDeadline = shouldStopOfLastCall();
        await referralQualificationSweepJob.handler(
            context(false, { signal: controller.signal, deadlineAt: far })
        );
        const cancellable = shouldStopOfLastCall();

        // Assert
        expect(noBudget()).toBe(false);
        expect(farDeadline()).toBe(false);
        expect(nearDeadline()).toBe(true);
        expect(cancellable()).toBe(false);
        controller.abort();
        expect(cancellable()).toBe(true);
    });

    it('reports item failures without throwing', async () => {
        mockSweep.mockResolvedValue(summary({ failed: 2 }));
        await expect(referralQualificationSweepJob.handler(context())).resolves.toMatchObject({
            success: false,
            errors: 2
        });
    });

    it('reports a sweep that cannot start (e.g. the system user is missing)', async () => {
        mockSweep.mockRejectedValue(new Error('System user is missing'));
        await expect(referralQualificationSweepJob.handler(context())).resolves.toMatchObject({
            success: false,
            errors: 1,
            message: 'Referral sweep failed: System user is missing'
        });
    });
});
