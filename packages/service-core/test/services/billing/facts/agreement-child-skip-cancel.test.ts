import { subscriptions, touristVipModel } from '@repo/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emitS13CancelledFacts } from '../../../../src/services/billing/grant/permanent-grant-s13.ts';
import { cancelDirectSubscription } from '../../../../src/services/billing/subscription/cancel-direct-subscription.service.ts';
import { cancelInheritedTouristVips } from '../../../../src/services/billing/subscription/cancel-inherited-tourist-vip.service.ts';
import { endScheduledServices } from '../../../../src/services/billing/subscription/end-scheduled-services.service.ts';
import { revokeSubscription } from '../../../../src/services/billing/subscription/revoke-subscription.service.ts';
import {
    CHILD_SKIP_CASES,
    childSkipNow,
    childSkipPorts,
    childSkipRow,
    fakeFactDb,
    ownerOf
} from './support/agreement-child-skip-fixtures.ts';

const state = vi.hoisted(() => ({ db: undefined as unknown, reading: undefined as unknown }));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => state.db
}));
// Only the work that surrounds each emitter is stubbed: the emitters themselves run for real.
vi.mock('../../../../src/services/billing/plan-migration/plan-migration-exit.ts', () => ({
    exitPlanMigration: async () => undefined
}));
vi.mock('../../../../src/services/billing/subscription/scheduled-change-discard.ts', () => ({
    discardScheduledChange: async () => undefined
}));
vi.mock('../../../../src/services/billing/subscription/manual-installment-close.ts', () => ({
    closeAwaitingManualInstallmentsInTx: async () => undefined
}));
vi.mock('../../../../src/services/billing/subscription/succession-end.ts', () => ({
    closeSuccessionIfPredecessor: async () => ({ called: false })
}));
vi.mock('../../../../src/services/billing/subscription/complement-pause-s32.ts', () => ({
    pauseComplementsS32: async () => undefined
}));
vi.mock('../../../../src/services/billing/addon/addon-instance-a5.ts', async (original) => ({
    ...(await original<object>()),
    runOrphanhood: async () => ({ cancelled: [] })
}));
vi.mock('../../../../src/services/billing/coverage/coverage-loss.ts', () => ({
    recordCoverageLossIfUncovered: async () => ({ recorded: false }),
    recordCoverageLossForRow: async () => ({ recorded: false })
}));
vi.mock(
    '../../../../src/services/billing/subscription/revocation-reading.ts',
    async (original) => ({
        ...(await original<object>()),
        readRevocation: async () => state.reading
    })
);
vi.mock('../../../../src/services/billing/subscription/revocation-refund.ts', async (original) => ({
    ...(await original<object>()),
    requestRevocationRefund: async () => ({ refundId: 'refund' })
}));
vi.mock(
    '../../../../src/services/billing/reconciliation/provider-cancellation-decision.ts',
    () => ({ recordProviderCancellationDecided: async () => undefined })
);

afterEach(() => vi.restoreAllMocks());

describe.each(CHILD_SKIP_CASES)('cancellation facts of $name (HOS-3543)', ({
    paymentMethod,
    facts
}) => {
    /** Every fact is a cancellation of the driven row, on the path under test. */
    const expectFacts = (emit: ReturnType<typeof vi.fn>, id: string, path: string) =>
        expect(
            emit.mock.calls.map(([fact]) => [fact.kind, fact.subscriptionId, fact.path])
        ).toEqual(Array.from({ length: facts }, () => ['SUBSCRIPTION_CANCELLED', id, path]));

    it.each([
        ['GRACE_PERIOD', 'DIRECT_FROM_GRACE'],
        ['SUSPENDED', 'DIRECT_FROM_SUSPENDED']
    ])(`emits ${facts} on a direct cancellation from %s`, async (status, path) => {
        const row = childSkipRow({ paymentMethod, status });
        const ports = childSkipPorts();
        state.db = fakeFactDb(new Map([[subscriptions, [row]]]));
        const act = cancelDirectSubscription(
            { actor: ownerOf(row), subscriptionId: row.id },
            ports
        );
        // A child never reaches the emitter: the act itself belongs to its payer (HOS-3578).
        if (paymentMethod === 'AGREEMENT')
            await expect(act).rejects.toMatchObject({ reason: 'AGREEMENT_CHILD_ACT_ON_PAYER' });
        else expect((await act).outcome).toBe('CANCELLED');
        expectFacts(ports.billingFacts.emit, row.id, path);
    });

    it(`emits ${facts} when the service ends`, async () => {
        const row = childSkipRow({
            paymentMethod,
            status: 'CANCEL_SCHEDULED',
            serviceEndsAt: childSkipNow
        });
        const ports = childSkipPorts();
        // The fake selector hands the row over whatever its filters say: that is the backstop.
        const db = fakeFactDb(new Map([[subscriptions, [row]]]));
        const result = await endScheduledServices({ limit: 1, db }, {
            ...ports,
            addonPolicy: vi.fn(),
            listing: vi.fn(),
            liveAnchors: vi.fn(),
            payments: {}
        } as never);
        expect(result.principals).toEqual({ cancelled: 1, failed: 0 });
        expectFacts(ports.billingFacts.emit, row.id, 'SERVICE_END');
    });

    it(`emits ${facts} on a revocation`, async () => {
        const row = childSkipRow({ paymentMethod, status: 'ACTIVE' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(new Map([[subscriptions, [row]]]));
        state.reading = {
            subscriptionId: row.id,
            class: row.class,
            userId: row.userId,
            vertical: row.vertical,
            origin: row.status,
            authorizationId: null,
            paymentMethod,
            cardPayer: false,
            payment: { source: { kind: 'PAYMENT', id: 'payment' }, amount: 1 },
            windowEndsAt: childSkipNow
        };
        const result = await revokeSubscription(
            { actor: ownerOf(row), subscriptionId: row.id },
            ports
        );
        expect(result.refundId).toBe('refund');
        expectFacts(ports.billingFacts.emit, row.id, 'REVOKED');
    });

    it(`emits ${facts} when an inherited Tourist VIP closes`, async () => {
        const row = childSkipRow({ paymentMethod, status: 'ACTIVE' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(new Map());
        vi.spyOn(touristVipModel, 'findCancellableRows').mockResolvedValue([
            { subscription: row, providerLink: null }
        ] as never);
        vi.spyOn(touristVipModel, 'closeCancelledVip').mockResolvedValue(true);
        const result = await cancelInheritedTouristVips(
            { userId: row.userId },
            { ...ports, touristVipInheritance: { inherits: async () => true } }
        );
        expect(result.cancelled).toBe(1);
        expectFacts(ports.billingFacts.emit, row.id, 'INHERITED_BY_PLAN');
    });

    it(`emits ${facts} when a permanent grant takes the vertical over`, () => {
        const row = childSkipRow({ paymentMethod, status: 'ACTIVE' });
        const { billingFacts } = childSkipPorts();
        emitS13CancelledFacts({
            rows: [
                {
                    subscriptionId: row.id,
                    userId: row.userId,
                    vertical: row.vertical,
                    origin: 'ACTIVE',
                    authorizationId: null,
                    paymentMethod,
                    cardPayer: false
                }
            ],
            now: childSkipNow,
            billingFacts
        });
        expectFacts(billingFacts.emit, row.id, 'INHERITED_BY_PLAN');
    });
});
