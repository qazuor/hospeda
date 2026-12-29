/** HOS-3368 (AC-18.10): the receipt mail knows whether the customer of an agreement can enter. */
import { eq, payments, users } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { endableAgreement, mailsOf } from './support/agreement-cancel-fixtures.js';
import { creditedCharge, retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { paymentFixture } from './support/payment-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const template = 'billing.payment-credited';

describe('the credited payment of an agreement', () => {
    it.each([
        ['never claimed', { provisionedAt: new Date('2026-12-01T12:00:00.000Z') }, true],
        [
            'claimed',
            {
                provisionedAt: new Date('2026-12-01T12:00:00.000Z'),
                claimedAt: new Date('2026-12-02T12:00:00.000Z')
            },
            false
        ],
        ['opened by the customer', { provisionedAt: null }, false]
    ])('of an account %s says accountUnclaimed', async (_name, account, accountUnclaimed) => {
        const { f, ports } = await endableAgreement();
        await getServiceTestDb().update(users).set(account).where(eq(users.id, f.userId));

        await creditedCharge(f, ports);

        const mails = await mailsOf({ userId: f.userId, template });
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toEqual({
            paymentId: expect.any(String),
            subscriptionId: f.payerId,
            planName: null,
            amountMinor: f.amount.amountMinor,
            currency: 'ARS',
            receiptId: expect.any(String),
            receiptNumber: expect.any(Number),
            accountUnclaimed
        });
    });

    it('leaves the payload of an ordinary subscription as it was', async () => {
        const fixture = await paymentFixture();
        const [payment] = await getServiceTestDb()
            .insert(payments)
            .values({
                subscriptionId: fixture.started.subscriptionId,
                amount: 250000,
                currency: 'ARS',
                status: 'PENDING',
                provider: fixture.link.provider,
                providerFactId: `fact-${crypto.randomUUID()}`,
                factAt: fixture.clock.now()
            })
            .returning();

        await creditPayment(
            { paymentId: payment?.id ?? '', chargeCreatedAt: fixture.clock.now() },
            { clock: fixture.clock }
        );

        const [mail] = await mailsOf({ userId: fixture.user.id, template });
        expect(Object.keys((mail?.payload ?? {}) as object).sort()).toEqual([
            'amountMinor',
            'currency',
            'paymentId',
            'planName',
            'receiptId',
            'receiptNumber',
            'subscriptionId'
        ]);
    });
});
