import { eq, promoRedemptions } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { redeemDiscountCode } from '../../../src/services/billing/promo/redeem-discount-code.service.js';
import { redeemTrialExtensionCode } from '../../../src/services/billing/promo/redeem-trial-extension-code.service.js';
import {
    type AgreementFixtureState,
    agreementFixtureNow,
    seedAgreement
} from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb } from './helpers.ts';
import { retirePromoFixtures, seedPromoCode } from './support/promo-fixtures.js';

afterAll(closeServiceTestPool);
afterEach(retirePromoFixtures);

const now = agreementFixtureNow;
const clock = { now: () => now };

const liveStates: readonly AgreementFixtureState[] = [
    'PENDING',
    'ACTIVE',
    'GRACE',
    'SUSPENDED',
    'CANCEL_SCHEDULED'
];

async function redemptionCount(promoCodeId: string): Promise<number> {
    const rows = await getServiceTestDb()
        .select({ id: promoRedemptions.id })
        .from(promoRedemptions)
        .where(eq(promoRedemptions.promoCodeId, promoCodeId));
    return rows.length;
}

describe('agreement promo refusal (AC-7.3)', () => {
    it.each(
        liveStates
    )('discount code refused in a vertical with a %s live child, unconsumed', async (state) => {
        const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state, lines: [{ vertical: 'venue' }] })
        );
        const promo = await seedPromoCode({ discountKind: 'FIXED', value: 100 });
        await expect(
            redeemDiscountCode(
                { userId: f.userId, code: promo.code, vertical: 'venue' },
                { provider: fake, clock }
            )
        ).rejects.toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_MANAGED'
        });
        expect(await redemptionCount(promo.id)).toBe(0);
    });

    it.each(
        liveStates
    )('trial extension code refused in a vertical with a %s live child, unconsumed', async (state) => {
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state, lines: [{ vertical: 'venue' }] })
        );
        const promo = await seedPromoCode({ effectKind: 'TRIAL_EXTENSION', extensionDays: 5 });
        const extendTrial = async () => ({ outcome: 'ACCEPTED' as const });
        await expect(
            redeemTrialExtensionCode(
                { userId: f.userId, code: promo.code, vertical: VerticalEnum.VENUE },
                { extendTrial, clock }
            )
        ).rejects.toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_MANAGED'
        });
        expect(await redemptionCount(promo.id)).toBe(0);
    });

    it('a vertical without a live child keeps redeeming', async () => {
        const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const extension = await seedPromoCode({ effectKind: 'TRIAL_EXTENSION', extensionDays: 5 });
        await expect(
            redeemTrialExtensionCode(
                { userId: f.userId, code: extension.code, vertical: VerticalEnum.ACCOMMODATION },
                { extendTrial: async () => ({ outcome: 'ACCEPTED' as const }), clock }
            )
        ).resolves.toMatchObject({ outcome: 'REDEEMED', days: 5 });

        const discount = await seedPromoCode({ discountKind: 'FIXED', value: 100 });
        await expect(
            redeemDiscountCode(
                { userId: f.userId, code: discount.code, vertical: 'accommodation' },
                { provider: fake, clock }
            )
        ).rejects.toMatchObject({ reason: 'PROMO_NO_ELIGIBLE_SUBSCRIPTION' });
        expect(await redemptionCount(discount.id)).toBe(0);
    });
});
