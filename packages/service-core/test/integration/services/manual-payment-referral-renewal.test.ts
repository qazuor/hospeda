import { eq, manualPaymentModel, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { qualifyReferralOnCredit } from '../../../src/services/billing/referral/referral-qualification.service.js';
import { registerManualPayment } from '../../../src/services/billing/subscription/register-manual-payment.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { manualReferralFixture } from './support/manual-referral-fixtures.js';
import { readReferral } from './support/referral-fixtures.js';

afterAll(closeServiceTestPool);

describe('manual agreement renewal referral isolation', () => {
    it('does not qualify or touch a signed-up referral on renewal after first-payment qualification failed', async () => {
        const fixture = await manualReferralFixture();
        const first = await registerManualPayment(fixture.input, {
            ...fixture.ports,
            referralQualification: {
                qualifyOnCredit: async () => {
                    throw new Error('Referral step unavailable');
                }
            }
        });
        expect(first).toMatchObject({ outcome: 'REGISTERED', effect: 'S29' });
        expect(await readReferral(fixture.referral.id)).toEqual(fixture.referral);
        const db = getServiceTestDb();
        const [payer] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, fixture.input.subscriptionId));
        expect(payer?.status).toBe('ACTIVE');
        const installment = await db.transaction((tx) =>
            manualPaymentModel.insertAwaitingInstallment({
                subscriptionId: fixture.input.subscriptionId,
                periodStart: first.nextChargeAt,
                tx
            })
        );
        const qualifyOnCredit = vi.fn(qualifyReferralOnCredit);
        const renewed = await registerManualPayment(
            { ...fixture.input, manualPaymentId: installment.id },
            {
                ...fixture.ports,
                clock: { now: () => first.nextChargeAt },
                referralQualification: { qualifyOnCredit }
            }
        );
        expect(renewed).toMatchObject({ outcome: 'REGISTERED', effect: 'NONE' });
        expect(await readReferral(fixture.referral.id)).toEqual(fixture.referral);
        expect(qualifyOnCredit).not.toHaveBeenCalled();
    });
});
