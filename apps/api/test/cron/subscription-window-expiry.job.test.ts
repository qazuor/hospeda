import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const {
    mockCredited,
    mockCreditedAddons,
    mockClosedCheckouts,
    mockExpire,
    mockAddonExpire,
    mockInstanceExpire,
    mockSweep,
    mockClock,
    mockProvider,
    mockComplementPorts
} = vi.hoisted(() => ({
    mockCredited: vi.fn(),
    mockCreditedAddons: vi.fn(),
    mockClosedCheckouts: vi.fn(),
    mockExpire: vi.fn(),
    mockAddonExpire: vi.fn(),
    mockInstanceExpire: vi.fn(),
    mockSweep: vi.fn(),
    mockClock: { now: vi.fn(() => new Date('2026-10-08T20:00:00.000Z')) },
    mockProvider: { readAuthorization: vi.fn() },
    mockComplementPorts: {
        addonPolicy: vi.fn(),
        listing: vi.fn(),
        liveAnchors: { hasLiveAnchor: vi.fn() }
    }
}));
vi.mock('@repo/verticals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/verticals')>()),
    createPlanCatalogInverse: () => ({ changeDirection: vi.fn() })
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    planCatalogModel: {}
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    activateCreditedPendingAddons: mockCreditedAddons,
    activateCreditedPendingAuthorizations: mockCredited,
    cancelAddonsAfterClosedCheckouts: mockClosedCheckouts,
    expireAuthorizationWindows: mockExpire,
    expireAddonAuthorizationWindows: mockAddonExpire,
    expireAddonInstances: mockInstanceExpire,
    sweepInheritedTouristVips: mockSweep
}));
vi.mock('../../src/utils/clock.js', () => ({ getClock: () => ({ clock: mockClock }) }));
vi.mock('../../src/utils/payment-provider.js', () => ({ getPaymentProvider: () => mockProvider }));
vi.mock('../../src/utils/billing-complement-ports.js', () => ({
    buildComplementPolicyPorts: () => mockComplementPorts
}));
vi.mock('../../src/routes/billing-addon/withdrawal-ports.js', () => ({
    buildAddonWithdrawalPorts: () => ({ provider: mockProvider, clock: mockClock })
}));

import { subscriptionWindowExpiryJob } from '../../src/cron/jobs/subscription-window-expiry.job';
import { beforeCancelNotice } from '../../src/routes/billing-subscription/before-cancel-notice';
import { touristVipInheritance } from '../../src/routes/billing-subscription/tourist-vip-inheritance';
import { sendClaimLinkAfterActivation } from '../../src/services/agreement-offer/send-claim-link-after-activation';
import { getAnalyticsFactSink } from '../../src/utils/analytics/analytics-facts';
import { getCoverageNotices } from '../../src/utils/listing-access/coverage-notices';
import { createApiListingInverse } from '../../src/utils/listing-publication/listing-inverse';

const context = (dryRun = false): CronJobContext => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: new Date('2026-10-08T19:00:00.000Z'),
    runId: 'run-b3-window',
    correlationId: '00000000-0000-4000-8000-00000000c0de',
    dryRun
});

beforeEach(() => {
    vi.clearAllMocks();
    mockCredited.mockResolvedValue({
        candidates: 0,
        activated: 1,
        notActive: 0,
        skipped: 0,
        failed: 0,
        touristVipCancelled: 0
    });
    mockExpire.mockResolvedValue({
        abandoned: 3,
        activated: 2,
        cancelCalls: 2,
        noticePending: 1,
        skipped: 0,
        touristVipCancelled: 0,
        retainedReevaluated: 1,
        failed: 0
    });
    mockCreditedAddons.mockResolvedValue({
        candidates: 0,
        activated: 0,
        notActive: 0,
        skipped: 0,
        failed: 0
    });
    mockClosedCheckouts.mockResolvedValue({
        examined: 0,
        cancelled: 0,
        failed: 0,
        providerFailures: 0
    });
    mockSweep.mockResolvedValue({ cancelled: 1, deferred: 2, skipped: 0 });
    mockInstanceExpire.mockResolvedValue({ examined: 2, expired: 2, skipped: 0, failed: 0 });
    mockAddonExpire.mockResolvedValue({
        examined: 2,
        activated: 1,
        abandoned: 1,
        deferred: 0,
        noticePending: 0,
        failed: 0
    });
});

describe('subscription-window-expiry cron', () => {
    it('registers the expected cadence and ports, and counts terminal transitions', async () => {
        expect(subscriptionWindowExpiryJob).toMatchObject({
            name: 'subscription-window-expiry',
            schedule: '7-59/15 * * * *',
            enabled: true,
            timeoutMs: 120_000
        });
        const result = await subscriptionWindowExpiryJob.handler(context());
        expect(mockCredited).toHaveBeenCalledWith(100, {
            provider: mockProvider,
            clock: mockClock,
            beforeCancelNotice,
            touristVipInheritance,
            coverageNotices: getCoverageNotices(),
            billingFacts: getAnalyticsFactSink(),
            changeDirection: expect.any(Function),
            complements: mockComplementPorts,
            successionCloser: expect.objectContaining({ closeSuccession: expect.any(Function) }),
            successionSettler: expect.any(Function),
            scheduledChangeApplier: expect.objectContaining({
                applyScheduledChange: expect.any(Function)
            }),
            afterAgreementActivatedForCustomer: sendClaimLinkAfterActivation
        });
        expect(mockExpire).toHaveBeenCalledWith(100, {
            provider: mockProvider,
            clock: mockClock,
            beforeCancelNotice,
            touristVipInheritance,
            coverageNotices: getCoverageNotices(),
            billingFacts: getAnalyticsFactSink(),
            changeDirection: expect.any(Function),
            complements: mockComplementPorts,
            successionCloser: expect.objectContaining({ closeSuccession: expect.any(Function) }),
            successionSettler: expect.any(Function),
            scheduledChangeApplier: expect.objectContaining({
                applyScheduledChange: expect.any(Function)
            }),
            afterAgreementActivatedForCustomer: sendClaimLinkAfterActivation
        });
        expect(mockInstanceExpire).toHaveBeenCalledWith(100, {
            clock: mockClock,
            coverageNotices: getCoverageNotices(),
            listing: expect.any(Function)
        });
        expect(createApiListingInverse().listing).toEqual(expect.any(Function));
        expect(mockSweep).toHaveBeenCalledWith(100, {
            provider: mockProvider,
            clock: mockClock,
            beforeCancelNotice,
            touristVipInheritance,
            coverageNotices: getCoverageNotices(),
            billingFacts: getAnalyticsFactSink()
        });
        expect(mockAddonExpire).toHaveBeenCalledWith(100, {
            provider: mockProvider,
            clock: mockClock,
            beforeCancelNotice,
            coverageNotices: getCoverageNotices(),
            // HOS-1883: A3 emits the add-on abandonment facts through the same sink.
            billingFacts: getAnalyticsFactSink(),
            ...mockComplementPorts
        });
        // HOS-1533: S2 and the VIP closure notify the ONE process-wide registry (identity, not shape).
        expect(mockCredited.mock.invocationCallOrder[0]).toBeLessThan(
            mockExpire.mock.invocationCallOrder[0]!
        );
        expect(mockExpire.mock.invocationCallOrder[0]).toBeLessThan(
            mockAddonExpire.mock.invocationCallOrder[0]!
        );
        expect(mockAddonExpire.mock.invocationCallOrder[0]).toBeLessThan(
            mockInstanceExpire.mock.invocationCallOrder[0]!
        );
        expect(mockInstanceExpire.mock.invocationCallOrder[0]).toBeLessThan(
            mockSweep.mock.invocationCallOrder[0]!
        );
        expect(mockExpire.mock.calls[0]?.[1].coverageNotices).toBe(getCoverageNotices());
        expect(mockExpire.mock.calls[0]?.[1].billingFacts).toBe(getAnalyticsFactSink());
        expect(mockSweep.mock.calls[0]?.[1].coverageNotices).toBe(getCoverageNotices());
        expect(result).toMatchObject({
            success: true,
            processed: 10,
            errors: 0,
            // HOS-1561 H9: branch 2's re-evaluation count reaches the run's details.
            details: { cancelled: 1, deferred: 2, retainedReevaluated: 1 }
        });
    });

    it('counts failed rows from credited recovery and continues other sweeps', async () => {
        mockCredited.mockResolvedValue({
            candidates: 2,
            activated: 0,
            notActive: 0,
            skipped: 0,
            failed: 2,
            touristVipCancelled: 0
        });
        const result = await subscriptionWindowExpiryJob.handler(context());
        expect(mockExpire).toHaveBeenCalled();
        expect(mockSweep).toHaveBeenCalled();
        expect(result).toMatchObject({
            success: true,
            errors: 2,
            details: { creditedPending: { failed: 2 } }
        });
    });

    it('continues after credited recovery rejects', async () => {
        mockCredited.mockRejectedValue(new Error('recovery failed'));
        const result = await subscriptionWindowExpiryJob.handler(context());
        expect(mockExpire).toHaveBeenCalled();
        expect(mockSweep).toHaveBeenCalled();
        expect(result).toMatchObject({ success: false });
        expect(result.errors).toBeGreaterThanOrEqual(1);
    });

    it('continues the later sweep when A4 rejects after A3', async () => {
        mockInstanceExpire.mockRejectedValue(new Error('A4 failed'));
        const result = await subscriptionWindowExpiryJob.handler(context());
        expect(mockAddonExpire).toHaveBeenCalledTimes(1);
        expect(mockInstanceExpire).toHaveBeenCalledTimes(1);
        expect(mockSweep).toHaveBeenCalledTimes(1);
        expect(result).toMatchObject({ success: false, errors: 1, processed: 8 });
    });

    it('does not call the service in dry run', async () => {
        const result = await subscriptionWindowExpiryJob.handler(context(true));
        expect(result).toMatchObject({ success: true, processed: 0, details: { dryRun: true } });
        expect(mockExpire).not.toHaveBeenCalled();
        expect(mockAddonExpire).not.toHaveBeenCalled();
        expect(mockInstanceExpire).not.toHaveBeenCalled();
    });

    it('cancels the addons of closed checkouts after the window expiry, and counts them (HOS-4523)', async () => {
        mockClosedCheckouts.mockResolvedValue({
            examined: 3,
            cancelled: 2,
            failed: 1,
            providerFailures: 0
        });
        const baseline = 10;

        const result = await subscriptionWindowExpiryJob.handler(context());

        expect(mockClosedCheckouts).toHaveBeenCalledWith(
            100,
            expect.objectContaining({ provider: mockProvider, clock: mockClock })
        );
        expect(mockExpire.mock.invocationCallOrder[0]).toBeLessThan(
            mockClosedCheckouts.mock.invocationCallOrder[0] ?? 0
        );
        expect(result).toMatchObject({ success: true, processed: baseline + 2, errors: 1 });
    });

    it('a failure of that pass fails the run and does not stop the VIP sweep (HOS-4523)', async () => {
        mockClosedCheckouts.mockRejectedValue(new Error('db down'));

        const result = await subscriptionWindowExpiryJob.handler(context());

        expect(result).toMatchObject({ success: false, errors: 1 });
        expect(mockSweep).toHaveBeenCalledTimes(1);
    });

    it('activates paid pending addons before the addon windows expire, and counts them (HOS-4526)', async () => {
        mockCreditedAddons.mockResolvedValue({
            candidates: 4,
            activated: 2,
            notActive: 1,
            skipped: 0,
            failed: 1
        });

        const result = await subscriptionWindowExpiryJob.handler(context());

        expect(mockCreditedAddons).toHaveBeenCalledWith(
            100,
            expect.objectContaining({
                provider: mockProvider,
                clock: mockClock,
                complements: mockComplementPorts,
                coverageNotices: getCoverageNotices()
            })
        );
        expect(mockCreditedAddons.mock.invocationCallOrder[0]).toBeLessThan(
            mockAddonExpire.mock.invocationCallOrder[0] ?? 0
        );
        expect(result).toMatchObject({ success: true, processed: 12, errors: 1 });
    });

    it('a failure of that pass fails the run and does not stop the expiry (HOS-4526)', async () => {
        mockCreditedAddons.mockRejectedValue(new Error('db down'));

        const result = await subscriptionWindowExpiryJob.handler(context());

        expect(result).toMatchObject({ success: false, errors: 1 });
        expect(mockExpire).toHaveBeenCalledTimes(1);
        expect(mockAddonExpire).toHaveBeenCalledTimes(1);
    });
});
