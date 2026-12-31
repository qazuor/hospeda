import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types.js';

const { mockRun, mockClock, mockProvider } = vi.hoisted(() => ({
    mockRun: vi.fn(),
    mockProvider: { name: 'provider' },
    mockClock: { now: vi.fn(() => new Date('2031-12-04T13:00:00.000Z')) }
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    runAgreementConsistencyCheck: mockRun
}));
vi.mock('../../src/utils/clock.js', () => ({ getClock: () => ({ clock: mockClock }) }));
vi.mock('../../src/utils/payment-provider.js', () => ({
    getPaymentProvider: () => mockProvider
}));

import { billingAgreementConsistencyCheckJob } from '../../src/cron/jobs/billing-agreement-consistency-check.job.js';
import { cronJobs } from '../../src/cron/registry.js';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest.js';
import { getCoverageNotices } from '../../src/utils/listing-access/coverage-notices.js';
import { readListingsInVertical } from '../../src/utils/listing-publication/listings-in-vertical-reader.js';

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
        addonOnChild: { subscriptionIds: [], failedPayerIds: [] },
        duplicatedTouristVip: { subscriptionIds: [], failedPayerIds: [] },
        staleApplyingVersions: { subscriptionIds: [], failedPayerIds: [] },
        ...overrides
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    mockRun.mockResolvedValue(summary());
});

describe('HOS-3601 billing-agreement-consistency-check cron', () => {
    it('registers an enabled exclusive hourly job on minute 38', () => {
        expect(billingAgreementConsistencyCheckJob).toMatchObject({
            name: 'billing-agreement-consistency-check',
            schedule: '38 * * * *',
            exclusive: true,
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

    it('wires the production listing reader and the one coverage-notice registry', async () => {
        const signal = new AbortController().signal;
        await billingAgreementConsistencyCheckJob.handler({ ...context(), signal });

        expect(mockRun).toHaveBeenCalledTimes(1);
        const [input, ports] = mockRun.mock.calls[0] ?? [];
        expect(input).toEqual({ now: mockClock.now(), dryRun: false, signal });
        expect(ports.providerReads).toEqual({ provider: mockProvider, clock: mockClock });
        expect(ports.listingsInVertical).toBe(readListingsInVertical);
        expect(ports.coverageNotices).toBe(getCoverageNotices());
    });

    // Without these ports the service skips the expiry half: offers would never expire.
    it('wires the ports of the offer expiry', async () => {
        await billingAgreementConsistencyCheckJob.handler(context());

        const [, ports] = mockRun.mock.calls[0] ?? [];
        expect(ports.offerExit).toEqual({
            provider: mockProvider,
            clock: mockClock,
            beforeCancelNotice: expect.objectContaining({ beforeCancel: expect.any(Function) }),
            coverageNotices: getCoverageNotices()
        });
    });

    it('an offer that could not be expired fails the run', async () => {
        mockRun.mockResolvedValueOnce(
            summary({
                offerExpiry: { agreementIds: ['offer-a'], failedAgreementIds: ['offer-b'] }
            })
        );
        const result = await billingAgreementConsistencyCheckJob.handler(context());
        expect(result).toMatchObject({
            success: false,
            processed: 4,
            errors: 1,
            details: { expiredOffers: ['offer-a'], failedOffers: ['offer-b'] }
        });
    });

    it('passes dryRun through and reports nothing acted on', async () => {
        const result = await billingAgreementConsistencyCheckJob.handler(context(true));
        expect(mockRun).toHaveBeenCalledWith(
            { now: mockClock.now(), dryRun: true, signal: undefined },
            expect.objectContaining({ listingsInVertical: expect.any(Function) })
        );
        expect(result).toMatchObject({
            success: true,
            processed: 3,
            errors: 0,
            details: { dryRun: true }
        });
    });

    it('summarizes the child counts of every check', async () => {
        mockRun.mockResolvedValueOnce(
            summary({
                addonOnChild: { subscriptionIds: ['child-d'], failedPayerIds: [] },
                duplicatedTouristVip: { subscriptionIds: ['principal-e'], failedPayerIds: [] },
                staleApplyingVersions: { subscriptionIds: ['payer-f'], failedPayerIds: [] }
            })
        );
        const result = await billingAgreementConsistencyCheckJob.handler(context());
        expect(mockRun).toHaveBeenCalledWith(
            { now: mockClock.now(), dryRun: false, signal: undefined },
            expect.objectContaining({ listingsInVertical: expect.any(Function) })
        );
        expect(result).toMatchObject({
            success: true,
            processed: 6,
            errors: 0,
            details: {
                misalignedChildren: ['child-a'],
                orphanedChildren: ['child-b', 'child-c'],
                addonOnChild: ['child-d'],
                duplicatedTouristVip: ['principal-e'],
                staleApplyingVersions: ['payer-f'],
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

    it('an orphaned child that could not be closed alone fails the run', async () => {
        mockRun.mockResolvedValueOnce(
            summary({
                orphanedChildren: {
                    subscriptionIds: [],
                    failedPayerIds: ['00000000-0000-4000-8000-0000000000cc']
                }
            })
        );
        const result = await billingAgreementConsistencyCheckJob.handler(context());
        expect(result).toMatchObject({
            success: false,
            errors: 1,
            details: { failedPayerIds: ['00000000-0000-4000-8000-0000000000cc'] }
        });
    });

    it('counts a failed add-on or Tourist VIP mark in errors and does not report success', async () => {
        mockRun.mockResolvedValueOnce(
            summary({
                addonOnChild: {
                    subscriptionIds: [],
                    failedPayerIds: ['00000000-0000-4000-8000-0000000000aa']
                },
                duplicatedTouristVip: {
                    subscriptionIds: [],
                    failedPayerIds: ['00000000-0000-4000-8000-0000000000bb']
                }
            })
        );
        const result = await billingAgreementConsistencyCheckJob.handler(context());
        expect(result).toMatchObject({ success: false, errors: 2 });
    });

    it('counts a failed stale decrease in errors', async () => {
        mockRun.mockResolvedValueOnce(
            summary({
                staleApplyingVersions: {
                    subscriptionIds: [],
                    failedPayerIds: ['00000000-0000-4000-8000-0000000000dd']
                }
            })
        );
        const result = await billingAgreementConsistencyCheckJob.handler(context());
        expect(result).toMatchObject({ success: false, errors: 1 });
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
