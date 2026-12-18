import type { SelectSubscription } from '@repo/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { readLivePromos, expectedAmount, previewCheckoutPromos, readRefereeRedemption } = vi.hoisted(
    () => ({
        readLivePromos: vi.fn(),
        expectedAmount: vi.fn(),
        previewCheckoutPromos: vi.fn(),
        readRefereeRedemption: vi.fn()
    })
);

vi.mock('@repo/db', () => ({ getDb: () => ({}) }));

vi.mock('@repo/service-core', () => ({
    readLivePromos,
    previewCheckoutPromos,
    readRefereeRedemption,
    createCutExpectedAmountPolicy: () => ({ expectedAmount })
}));

import {
    readPendingPromo,
    readPreviewPromo
} from '../../../src/routes/billing-subscription/read-pending-promo';

const subscription = {
    id: '73eb41e6-0000-4000-8000-000000000000',
    userId: '5d1c0a2e-0000-4000-8000-000000000000'
} as SelectSubscription;
const promo = (code: string, remainingCharges: number | null) => ({
    redemptionId: crypto.randomUUID(),
    promoCodeId: crypto.randomUUID(),
    code,
    discountKind: 'PERCENTAGE' as const,
    value: 20,
    remainingCharges,
    redeemedAt: new Date(),
    stackable: false,
    usableWithAnotherActive: false
});

describe('HOS-2382 readPendingPromo', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        readRefereeRedemption.mockResolvedValue(null);
        expectedAmount.mockResolvedValue({
            kind: 'COMPARABLE',
            amountMinor: 1440000,
            currency: 'ARS',
            source: 'ANCHORED'
        });
    });

    it('returns null without asking for an amount when no promo is live', async () => {
        readLivePromos.mockResolvedValue([]);
        expect(await readPendingPromo({ subscription })).toBeNull();
        expect(expectedAmount).not.toHaveBeenCalled();
    });

    it('returns the amount the provider will charge, the codes and the charges left', async () => {
        readLivePromos.mockResolvedValue([promo('SMOKES23', 3)]);
        expect(await readPendingPromo({ subscription })).toEqual({
            codes: ['SMOKES23'],
            amount: 1440000,
            chargesLeft: 3
        });
        expect(expectedAmount).toHaveBeenCalledWith({
            subscription,
            purpose: { kind: 'AUTHORIZATION' }
        });
    });

    it('reports an unlimited promo as null charges left', async () => {
        readLivePromos.mockResolvedValue([promo('FOREVER', null)]);
        expect((await readPendingPromo({ subscription }))?.chargesLeft).toBeNull();
    });

    it('uses the shortest finite duration when promos stack', async () => {
        readLivePromos.mockResolvedValue([promo('A', null), promo('B', 5), promo('C', 2)]);
        const result = await readPendingPromo({ subscription });
        expect(result?.chargesLeft).toBe(2);
        expect(result?.codes).toEqual(['A', 'B', 'C']);
    });

    it('flags the referee discount when it is one of the live promos (HOS-3143)', async () => {
        const referee = promo('REFERIDO-50', 1);
        readLivePromos.mockResolvedValue([referee]);
        readRefereeRedemption.mockResolvedValue({ promoRedemptionId: referee.redemptionId });

        expect((await readPendingPromo({ subscription }))?.referral).toBe(true);
    });

    it('does not flag a referee discount that sits on another attempt', async () => {
        readLivePromos.mockResolvedValue([promo('VERANO20', 1)]);
        readRefereeRedemption.mockResolvedValue({ promoRedemptionId: crypto.randomUUID() });

        expect(await readPendingPromo({ subscription })).not.toHaveProperty('referral');
    });

    it('returns null when the amount is not comparable', async () => {
        readLivePromos.mockResolvedValue([promo('X', 1)]);
        expectedAmount.mockResolvedValue({ kind: 'NOT_COMPARABLE', reason: 'NO_ANCHOR' });
        expect(await readPendingPromo({ subscription })).toBeNull();
    });
});

describe('HOS-3143 readPreviewPromo', () => {
    const now = new Date('2026-12-18T12:00:00.000Z');
    const plan = { amount: 1800000, currency: 'ARS' as const, cycle: 'monthly' as const };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('maps the checkout preview to the notice promo: the first charge the provider makes', async () => {
        // Arrange
        previewCheckoutPromos.mockResolvedValue({
            codes: ['REFERIDO-50'],
            amountMinor: 900000,
            chargesLeft: 1,
            referral: true
        });

        // Act
        const result = await readPreviewPromo({
            userId: 'user-1',
            vertical: 'accommodation',
            plan,
            pendingSubscriptionId: null,
            now
        });

        // Assert
        expect(result).toEqual({
            codes: ['REFERIDO-50'],
            amount: 900000,
            chargesLeft: 1,
            referral: true
        });
        expect(previewCheckoutPromos).toHaveBeenCalledWith({
            userId: 'user-1',
            vertical: 'accommodation',
            option: { amount: 1800000, currency: 'ARS', cycle: 'monthly' },
            typedCode: undefined,
            pendingSubscriptionId: null,
            now
        });
    });

    it('forwards a typed code and the pending row to the preview', async () => {
        previewCheckoutPromos.mockResolvedValue({
            codes: ['VERANO20'],
            amountMinor: 1440000,
            chargesLeft: 1,
            referral: false
        });

        await readPreviewPromo({
            userId: 'user-1',
            vertical: 'accommodation',
            plan,
            pendingSubscriptionId: subscription.id,
            promoCode: 'VERANO20',
            now
        });

        expect(previewCheckoutPromos).toHaveBeenCalledWith(
            expect.objectContaining({
                typedCode: 'VERANO20',
                pendingSubscriptionId: subscription.id
            })
        );
    });

    it('returns null when no promo would apply', async () => {
        previewCheckoutPromos.mockResolvedValue(null);

        expect(
            await readPreviewPromo({
                userId: 'user-1',
                vertical: 'accommodation',
                plan: { ...plan, cycle: 'annual' },
                pendingSubscriptionId: null,
                now
            })
        ).toBeNull();
    });

    it('lets a typed-code refusal through, so the route answers it like the start', async () => {
        const refusal = Object.assign(new Error('PROMO_CODE_NOT_FOUND'), {
            reason: 'PROMO_CODE_NOT_FOUND'
        });
        previewCheckoutPromos.mockRejectedValue(refusal);

        await expect(
            readPreviewPromo({
                userId: 'user-1',
                vertical: 'accommodation',
                plan,
                pendingSubscriptionId: null,
                promoCode: 'NOPE',
                now
            })
        ).rejects.toBe(refusal);
    });
});
