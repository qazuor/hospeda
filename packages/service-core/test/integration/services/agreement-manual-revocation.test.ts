import { coveredPeriods, eq, refunds } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { retryRefundProviderCalls } from '../../../src/services/billing/refund/retry-refund-provider-calls.service.js';
import { settleExternalRefund } from '../../../src/services/billing/refund/settle-external-refund.service.js';
import { registerManualPayment } from '../../../src/services/billing/subscription/register-manual-payment.service.js';
import { previewSubscriptionRevocation } from '../../../src/services/billing/subscription/revocation-reading.js';
import { revokeSubscription } from '../../../src/services/billing/subscription/revoke-subscription.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { agreementState } from './support/agreement-lifecycle-fixtures.js';
import {
    openInstallmentOf,
    retireManualAgreements
} from './support/agreement-manual-cycle-fixtures.js';
import { paidManualAgreement } from './support/agreement-manual-ending-fixtures.js';
import { seedDecrease } from './support/agreement-version-fixtures.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

describe('MANUAL agreement revocation', () => {
    it('selects the latest registration but prices its original installment before a decrease', async () => {
        const { f, actor, clock, ports } = await paidManualAgreement();
        clock.set({ at: new Date('2027-05-01T03:13:00.000Z') });
        const second = await openInstallmentOf(f, clock.now());
        await seedDecrease({
            agreement: f,
            amountMinor: 6000,
            status: 'ACTIVE',
            createdAt: new Date('2027-05-05T12:00:00.000Z')
        });
        clock.set({ at: new Date('2027-05-09T12:00:00.000Z') });
        await registerManualPayment(
            { actor, subscriptionId: f.payerId, manualPaymentId: second.manualPaymentId },
            { ...ports, agreementActivation: ports }
        );
        clock.advance({ ms: 9 * 86400000 });
        const preview = await previewSubscriptionRevocation(
            { actor, subscriptionId: f.payerId },
            ports
        );
        expect(preview.payment).toMatchObject({ id: second.manualPaymentId, amount: 9000 });
    });
    it('day 9 requests the full installment and only TOTAL settlement releases its period', async () => {
        const { f, actor, clock, ports, installment } = await paidManualAgreement();
        clock.advance({ ms: 9 * 86400000 });
        const cancel = vi.spyOn(f.provider, 'cancel');
        const refund = vi.spyOn(f.provider, 'refund');
        const preview = await previewSubscriptionRevocation(
            { actor, subscriptionId: f.payerId },
            ports
        );
        expect(preview).toMatchObject({
            payment: {
                source: 'MANUAL_PAYMENT',
                id: installment.id,
                amount: 9000,
                currency: 'ARS'
            },
            effects: { requestsRefund: true, cancelsAuthorization: false }
        });
        const result = await revokeSubscription(
            { actor, subscriptionId: f.payerId, expectedPaymentId: installment.id },
            ports
        );
        const db = getServiceTestDb();
        const rows = await db
            .select()
            .from(refunds)
            .where(eq(refunds.manualPaymentId, installment.id));
        expect(rows).toEqual([
            expect.objectContaining({ id: result.refundId, status: 'REQUESTED', amount: 9000 })
        ]);
        const state = await agreementState(f);
        expect([state.payer, ...state.children].map((row) => row.status)).toEqual(
            Array(4).fill('CANCELLED')
        );
        expect(state.agreement).toBe('ENDED');
        const periods = () =>
            db
                .select()
                .from(coveredPeriods)
                .where(eq(coveredPeriods.manualPaymentId, installment.id));
        expect((await periods())[0]?.releasedAt).toBeNull();
        await expect(
            retryRefundProviderCalls({ actor, refundId: result.refundId }, ports)
        ).rejects.toMatchObject({ reason: 'REFUND_NOT_CONFIRMED' });
        await settleExternalRefund(
            {
                actor,
                source: { kind: 'MANUAL_PAYMENT', id: installment.id },
                amount: 9000,
                channel: 'BANK_TRANSFER',
                reference: 'Manual revocation transfer',
                reason: 'MANUAL_PAYMENT_REFUND',
                refundId: result.refundId,
                manualPaymentScope: 'TOTAL'
            },
            ports
        );
        expect((await periods())[0]?.releasedAt).toEqual(clock.now());
        expect(cancel).not.toHaveBeenCalled();
        expect(refund).not.toHaveBeenCalled();
    });

    it('day 11 refuses from the registration date without writing', async () => {
        const { f, actor, clock, ports, installment } = await paidManualAgreement();
        clock.advance({ ms: 11 * 86400000 });
        const before = await agreementState(f);
        await expect(
            revokeSubscription({ actor, subscriptionId: f.payerId }, ports)
        ).rejects.toMatchObject({ reason: 'REVOCATION_WINDOW_CLOSED' });
        expect(await agreementState(f)).toEqual(before);
        expect(
            await getServiceTestDb()
                .select()
                .from(refunds)
                .where(eq(refunds.manualPaymentId, installment.id))
        ).toHaveLength(0);
    });

    it('the agreement staff permission precedes the closed window for preview and confirm', async () => {
        const { f, actor, clock, ports } = await paidManualAgreement();
        clock.advance({ ms: 11 * 86400000 });
        const forbidden = {
            ...actor,
            permissions: actor.permissions.filter(
                (permission) => permission !== PermissionEnum.BILLING_MANAGE_AGREEMENTS
            )
        };
        for (const act of [previewSubscriptionRevocation, revokeSubscription])
            await expect(
                act({ actor: forbidden, subscriptionId: f.payerId }, ports)
            ).rejects.toMatchObject({ reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' });
        expect((await agreementState(f)).payer.status).toBe('ACTIVE');
    });
});
