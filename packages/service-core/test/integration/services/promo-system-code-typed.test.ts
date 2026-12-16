/**
 * HOS-3104 security: a system promo code (`system_purpose` set) typed by a
 * person answers exactly like a missing code, `PROMO_CODE_NOT_FOUND`, on every
 * typed path, so it cannot be discovered by guessing. Only the referral flow
 * applies it, by id.
 */
import { getDb } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { redeemDiscountCode } from '../../../src/services/billing/promo/redeem-discount-code.service.js';
import { readPromoCode } from '../../../src/services/billing/promo/redeem-discount-eligibility.js';
import { redeemPromoCode } from '../../../src/services/billing/promo/redeem-promo-code.service.js';
import { redeemTrialExtensionCode } from '../../../src/services/billing/promo/redeem-trial-extension-code.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { checkout, checkoutFixture, typedCode } from './support/checkout-promo-fixtures.js';

afterAll(closeServiceTestPool);

const clock = { now: () => new Date('2026-12-20T03:00:00.000Z') };
const notFound = { code: 'NOT_FOUND', reason: 'PROMO_CODE_NOT_FOUND' };

async function systemCode() {
    getServiceTestDb();
    return typedCode({ discountKind: 'PERCENTAGE', value: 50, systemPurpose: 'REFERRAL_REFEREE' });
}

describe('HOS-3104 a system code typed by a person is NOT_FOUND', () => {
    it('readPromoCode', async () => {
        const code = await systemCode();
        await expect(
            getDb().transaction((tx) =>
                readPromoCode({ tx, code: code.code, vertical: VerticalEnum.ACCOMMODATION })
            )
        ).rejects.toMatchObject(notFound);
    });

    it('redeemDiscountCode', async () => {
        const code = await systemCode();
        await expect(
            redeemDiscountCode(
                {
                    userId: crypto.randomUUID(),
                    code: code.code,
                    vertical: VerticalEnum.ACCOMMODATION
                },
                { provider: {} as never, clock }
            )
        ).rejects.toMatchObject(notFound);
    });

    it('redeemTrialExtensionCode (never "not a trial extension", which would confirm it exists)', async () => {
        const code = await systemCode();
        const extendTrial = vi.fn();
        await expect(
            redeemTrialExtensionCode(
                {
                    userId: crypto.randomUUID(),
                    code: code.code,
                    vertical: VerticalEnum.ACCOMMODATION
                },
                { extendTrial, clock }
            )
        ).rejects.toMatchObject(notFound);
        expect(extendTrial).not.toHaveBeenCalled();
    });

    it('redeemPromoCode', async () => {
        const code = await systemCode();
        await expect(
            redeemPromoCode(
                {
                    userId: crypto.randomUUID(),
                    code: code.code,
                    vertical: VerticalEnum.ACCOMMODATION
                },
                { provider: {} as never, clock, extendTrial: vi.fn() }
            )
        ).rejects.toMatchObject(notFound);
    });

    it('the checkout promoCode input', async () => {
        const fixture = await checkoutFixture();
        const code = await systemCode();
        await expect(
            checkout(fixture, { billingOptionId: fixture.monthlyOptionId, promoCode: code.code })
        ).rejects.toMatchObject(notFound);
    });
});
