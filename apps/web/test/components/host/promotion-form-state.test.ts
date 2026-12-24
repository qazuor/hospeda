/**
 * HOS-3178: switching an edited promotion back to «Todas mis propiedades» must
 * tell the API to clear the target. `undefined` is dropped by JSON.stringify, so
 * the PATCH carried nothing and the stored `entityId` survived.
 */
import { OwnerPromotionUpdateInputSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildPromotionPayload,
    type PromotionFieldValues
} from '../../../src/components/host/promotion-form-state';

const ACC_UUID = '11111111-1111-4111-8111-111111111111';

const base: PromotionFieldValues = {
    title: 'Promo',
    description: '',
    discountType: 'percentage',
    discountValue: '10',
    validFrom: '2026-12-20',
    validUntil: '',
    minNights: '',
    maxRedemptions: '',
    entityId: '',
    vipOnly: false
};

describe('buildPromotionPayload target (HOS-3178)', () => {
    it('edit: a promotion that had a property and now has none sends entityId null', () => {
        const payload = buildPromotionPayload({
            fields: { ...base, entityId: '' },
            baseline: { ...base, entityId: ACC_UUID }
        });

        expect(payload.entityId).toBeNull();
        expect(JSON.parse(JSON.stringify(payload))).toHaveProperty('entityId', null);
        expect(OwnerPromotionUpdateInputSchema.safeParse(payload).success).toBe(true);
    });

    it('edit: an unchanged «all properties» promotion leaves the target out', () => {
        const payload = buildPromotionPayload({ fields: base, baseline: base });

        expect(payload.entityId).toBeUndefined();
    });

    it('edit: choosing a property sends its id', () => {
        const payload = buildPromotionPayload({
            fields: { ...base, entityId: ACC_UUID },
            baseline: base
        });

        expect(payload.entityId).toBe(ACC_UUID);
    });

    it('create: «all properties» omits entityId', () => {
        const payload = buildPromotionPayload({ fields: base });

        expect(payload.entityId).toBeUndefined();
        expect('entityId' in JSON.parse(JSON.stringify(payload))).toBe(false);
    });
});
