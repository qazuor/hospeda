import {
    billingOptions,
    emailOutbox,
    reconciliationInventoryModel,
    subscriptionModel,
    subscriptionPauses,
    subscriptions
} from '@repo/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mirrorOurCancellationOnActive } from '../../../../src/services/billing/notice/mirror-our-cancellation-on-active.ts';
import { afterSubscriptionActivated } from '../../../../src/services/billing/subscription/after-activation-commit.ts';
import { cancelActiveSubscription } from '../../../../src/services/billing/subscription/cancel-active-subscription.service.ts';
import { cancelPausedSubscription } from '../../../../src/services/billing/subscription/cancel-paused-subscription.service.ts';
import { cancelPendingAttempt } from '../../../../src/services/billing/subscription/cancel-pending-attempt.service.ts';
import { expireAuthorizationWindows } from '../../../../src/services/billing/subscription/expire-authorization-windows.service.ts';
import {
    CHILD_SKIP_CASES,
    childSkipNow,
    childSkipPorts,
    childSkipRow,
    fakeFactDb,
    ownerOf
} from './support/agreement-child-skip-fixtures.ts';

const state = vi.hoisted(() => ({
    db: undefined as unknown,
    pending: undefined as unknown,
    creditEndsAt: null as Date | null
}));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => state.db,
    findPendingAttemptById: async () => state.pending
}));
// Only the work that surrounds each emitter is stubbed: the emitters themselves run for real.
vi.mock('../../../../src/services/billing/subscription/s11-service-end.ts', async (original) => ({
    ...(await original<object>()),
    readS11ServiceEndFacts: async () => ({
        paidPeriodStart: null,
        everyMonths: 1,
        creditEndsAt: state.creditEndsAt
    })
}));
vi.mock('../../../../src/services/billing/plan-migration/plan-migration-exit.ts', () => ({
    exitPlanMigration: async () => undefined
}));
vi.mock('../../../../src/services/billing/subscription/scheduled-change-discard.ts', () => ({
    discardScheduledChange: async () => undefined
}));
vi.mock('../../../../src/services/billing/subscription/complement-s11-rule.ts', () => ({
    cancelComplementsByS11Rule: async () => ({ decided: [] }),
    cancelDecidedComplementsAtProvider: async () => ({ results: [] })
}));
vi.mock('../../../../src/services/billing/subscription/paid-after-cancellation-notice.ts', () => ({
    enqueuePaidAfterCancellationNotice: async () => undefined
}));
vi.mock('../../../../src/services/billing/subscription/signup-incomplete-notice.ts', () => ({
    enqueueSignupIncompleteNotice: async () => undefined
}));
vi.mock('../../../../src/services/billing/subscription/succession-end.ts', () => ({
    closeSuccessionIfPredecessor: async () => ({ called: false })
}));
vi.mock('../../../../src/services/billing/addon/addon-instance-a5.ts', async (original) => ({
    ...(await original<object>()),
    runOrphanhood: async () => ({ cancelled: [] })
}));
vi.mock('../../../../src/services/billing/coverage/coverage-loss.ts', () => ({
    recordCoverageLossIfUncovered: async () => ({ recorded: false }),
    recordCoverageLossForRow: async () => ({ recorded: false })
}));
vi.mock('../../../../src/services/billing/promo/promo-exhaustion-catch-up.ts', () => ({
    catchUpPromoExhaustion: async () => undefined
}));
vi.mock('../../../../src/services/billing/reconciliation/creations/creation-lookup.ts', () => ({
    readUnresolvedCreations: async () => ({ count: 0, payerEmails: [] })
}));
vi.mock(
    '../../../../src/services/billing/reconciliation/provider-cancellation-decision.ts',
    () => ({ recordProviderCancellationDecided: async () => undefined })
);
vi.mock(
    '../../../../src/services/billing/subscription/resolve-live-commitment.ts',
    async (original) => ({
        ...(await original<object>()),
        resolvePendingAttemptCancellability: () => ({ cancellable: true, providerLink: null })
    })
);

afterEach(() => {
    vi.restoreAllMocks();
    state.creditEndsAt = null;
});

/** The kinds the sink received, asserting each one names the driven row. */
function kindsFor(emit: ReturnType<typeof vi.fn>, subscriptionId: string): readonly string[] {
    return emit.mock.calls.map(([fact]) => {
        expect(fact.subscriptionId).toBe(subscriptionId);
        return fact.kind;
    });
}
const expected = (kind: string, facts: number) => Array.from({ length: facts }, () => kind);

describe.each(CHILD_SKIP_CASES)('billing facts of $name (HOS-3542)', ({ paymentMethod, facts }) => {
    it(`emits ${facts} SUBSCRIPTION_ACTIVATED`, async () => {
        const row = childSkipRow({ paymentMethod, status: 'ACTIVE' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(
            new Map<object, readonly object[]>([
                [
                    subscriptions,
                    [
                        {
                            subscription: row,
                            option: { id: 'o', cycle: 'monthly', amount: 1, currency: 'ARS' }
                        }
                    ]
                ],
                [billingOptions, []]
            ])
        );
        await afterSubscriptionActivated({ subscription: row }, ports);
        expect(kindsFor(ports.billingFacts.emit, row.id)).toEqual(
            expected('SUBSCRIPTION_ACTIVATED', facts)
        );
        expect(ports.coverageNotices.emitCoverageChanged).toHaveBeenCalledTimes(1);
    });

    it(`emits ${facts} CHECKOUT_ABANDONED when the window expires`, async () => {
        const row = childSkipRow({ paymentMethod, status: 'PENDING_AUTHORIZATION' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(new Map());
        vi.spyOn(subscriptionModel, 'findExpiredAuthorizationWindows').mockResolvedValue([
            { subscription: row, providerLink: null }
        ] as never);
        vi.spyOn(subscriptionModel, 'abandonPendingAuthorization').mockResolvedValue({
            wrote: true,
            closedCourtesyMonths: 0
        } as never);
        const summary = await expireAuthorizationWindows(1, {
            ...ports,
            touristVipInheritance: { inherits: async () => false }
        });
        expect(summary).toMatchObject({ abandoned: 1, failed: 0 });
        expect(kindsFor(ports.billingFacts.emit, row.id)).toEqual(
            expected('CHECKOUT_ABANDONED', facts)
        );
    });

    it(`emits ${facts} CHECKOUT_ABANDONED when the attempt is cancelled`, async () => {
        const row = childSkipRow({ paymentMethod, status: 'PENDING_AUTHORIZATION' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(new Map());
        state.pending = { subscription: row, providerLink: null, idempotencyKey: { key: 'k' } };
        vi.spyOn(reconciliationInventoryModel, 'lockSubscriptionForLink').mockResolvedValue({
            subscription: row,
            providerLink: null
        } as never);
        vi.spyOn(subscriptionModel, 'abandonReplacedPendingAuthorization').mockResolvedValue({
            wrote: true
        } as never);
        const act = cancelPendingAttempt({ subscriptionId: row.id, userId: row.userId }, ports);
        // A child never reaches the emitter: the act itself belongs to its payer (HOS-3578).
        if (paymentMethod === 'AGREEMENT')
            await expect(act).rejects.toMatchObject({ reason: 'AGREEMENT_CHILD_ACT_ON_PAYER' });
        else expect((await act).outcome).toBe('ABANDONED');
        expect(kindsFor(ports.billingFacts.emit, row.id)).toEqual(
            expected('CHECKOUT_ABANDONED', facts)
        );
    });

    it(`emits ${facts} CANCEL_SCHEDULED on S11`, async () => {
        const row = childSkipRow({ paymentMethod, status: 'ACTIVE' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(new Map([[subscriptions, [row]]]));
        const act = cancelActiveSubscription(
            { actor: ownerOf(row), subscriptionId: row.id },
            ports
        );
        // A child never reaches the emitter: the act itself belongs to its payer (HOS-3578).
        if (paymentMethod === 'AGREEMENT')
            await expect(act).rejects.toMatchObject({ reason: 'AGREEMENT_CHILD_ACT_ON_PAYER' });
        else expect((await act).outcome).toBe('SCHEDULED');
        expect(kindsFor(ports.billingFacts.emit, row.id)).toEqual(
            expected('CANCEL_SCHEDULED', facts)
        );
    });

    it(`emits ${facts} CANCEL_SCHEDULED on the mirror of our cancellation`, async () => {
        const row = childSkipRow({ paymentMethod, status: 'ACTIVE' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(
            new Map<object, readonly object[]>([
                [subscriptions, [row]],
                [emailOutbox, [{ id: 'notice' }]]
            ])
        );
        const result = await mirrorOurCancellationOnActive(
            { subscriptionId: row.id, readAt: childSkipNow, everyMonths: 1 },
            ports
        );
        expect(result.outcome).toBe('SCHEDULED');
        expect(kindsFor(ports.billingFacts.emit, row.id)).toEqual(
            expected('CANCEL_SCHEDULED', facts)
        );
        expect(ports.coverageNotices.emitCoverageChanged).toHaveBeenCalledTimes(1);
    });

    it.each([
        { kind: 'CANCEL_SCHEDULED', credit: new Date('2027-01-26T12:00:00Z') },
        { kind: 'SUBSCRIPTION_CANCELLED', credit: null }
    ])(`emits ${facts} $kind from a pause`, async ({ kind, credit }) => {
        const row = childSkipRow({ paymentMethod, status: 'PAUSED' });
        const ports = childSkipPorts();
        state.creditEndsAt = credit;
        state.db = fakeFactDb(
            new Map<object, readonly object[]>([
                [subscriptions, [row]],
                [subscriptionPauses, [{ id: 'pause' }]]
            ])
        );
        const result = await cancelPausedSubscription(
            { actor: ownerOf(row), subscriptionId: row.id },
            ports
        );
        expect(result.outcome).toBe(credit ? 'SCHEDULED' : 'CANCELLED');
        expect(kindsFor(ports.billingFacts.emit, row.id)).toEqual(expected(kind, facts));
    });
});
