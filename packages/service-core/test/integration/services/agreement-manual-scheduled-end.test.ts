import {
    agreements,
    eq,
    manualPaymentModel,
    reconciliationInventoryModel,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { propagatePayerTransition } from '../../../src/services/billing/agreement/propagate-payer-transition.ts';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { openDueManualInstallments } from '../../../src/services/billing/subscription/open-manual-installment.service.js';
import { serviceEndS12ForPayer } from '../../../src/services/billing/subscription/service-end-s12-agreement.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { decisionsOf, ownerActor } from './support/agreement-cancel-fixtures.js';
import { agreementState } from './support/agreement-lifecycle-fixtures.js';
import {
    installmentsOfPayer,
    retireManualAgreements
} from './support/agreement-manual-cycle-fixtures.js';
import { paidManualAgreement } from './support/agreement-manual-ending-fixtures.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

describe('MANUAL scheduled end', () => {
    it('AC-6.2 restores suspended manual children to the payer target and scheduled date', async () => {
        const { f, clock } = await paidManualAgreement();
        const db = getServiceTestDb();
        const serviceEndsAt = new Date('2027-05-01T03:00:00.000Z');
        await db.transaction(async (tx) => {
            await tx
                .update(subscriptions)
                .set({ status: 'SUSPENDED' })
                .where(eq(subscriptions.id, f.payerId));
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'SUSPENDED', cause: 'ARREARS' },
                now: clock.now(),
                onMismatch: 'MARK'
            });
        });
        const suspended = await agreementState(f);
        expect(suspended.children.every((child) => child.status === 'SUSPENDED')).toBe(true);
        expect(suspended.losses).toHaveLength(3);
        await db.transaction(async (tx) => {
            await tx
                .update(subscriptions)
                .set({ status: 'CANCEL_SCHEDULED', serviceEndsAt })
                .where(eq(subscriptions.id, f.payerId));
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'SUSPENDED',
                transition: { kind: 'REACTIVATED', target: 'CANCEL_SCHEDULED', serviceEndsAt },
                now: clock.now(),
                onMismatch: 'MARK'
            });
        });
        const state = await agreementState(f);
        for (const child of state.children)
            expect(child).toMatchObject({ status: 'CANCEL_SCHEDULED', serviceEndsAt });
    });
    it.each([
        'owner',
        'admin'
    ] as const)('preserves the calendar and the %s decision through S12', async (as) => {
        const { f, actor: staff, clock, ports } = await paidManualAgreement();
        const actor = as === 'owner' ? ownerActor(f.userId) : staff;
        const cancel = vi.spyOn(f.provider, 'cancel');
        const end = new Date('2027-05-01T03:00:00.000Z');
        const result = await cancelActiveSubscription({ actor, subscriptionId: f.payerId }, ports);
        expect(result.serviceEndsAt).toEqual(end);
        const state = await agreementState(f);
        expect(state.payer.nextChargeAt).toEqual(end);
        for (const row of [state.payer, ...state.children])
            expect(row).toMatchObject({ status: 'CANCEL_SCHEDULED', serviceEndsAt: end });
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S11' })).toEqual([
            expect.objectContaining({ actorType: as, actorId: actor.id })
        ]);
        const db = getServiceTestDb();
        const inventory = await reconciliationInventoryModel.listSweepInventoryPage({
            tx: db,
            limit: 10000
        });
        expect(inventory.some((row) => row.subscription.id === f.payerId)).toBe(false);
        const find = manualPaymentModel.findDueManualSubscriptions.bind(manualPaymentModel);
        vi.spyOn(manualPaymentModel, 'findDueManualSubscriptions').mockImplementation(
            async (input) => (await find(input)).filter((row) => row.id === f.payerId)
        );
        clock.set({ at: end });
        await openDueManualInstallments({ pageSize: 1000 }, { clock });
        expect(await installmentsOfPayer(f.payerId)).toHaveLength(1);
        await db.transaction((tx) =>
            serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now: end })
        );
        const [agreement] = await db
            .select()
            .from(agreements)
            .where(eq(agreements.id, f.agreementId));
        expect(agreement).toMatchObject({
            status: 'ENDED',
            endReason: as === 'owner' ? 'CUSTOMER_CANCELLED' : 'STAFF_CANCELLED'
        });
        expect(cancel).not.toHaveBeenCalled();
    });
});
