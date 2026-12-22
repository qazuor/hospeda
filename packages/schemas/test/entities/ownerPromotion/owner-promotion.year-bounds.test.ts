/**
 * HOS-3195: a promotion date with a 5-digit year used to parse (V8 reads
 * `20261-01-01` as year 20261), then reach Postgres as `+020261-...` and answer
 * 500. Every promotion date schema now refuses it as a validation error.
 */
import { describe, expect, it } from 'vitest';
import {
    OwnerPromotionCreateHttpSchema,
    OwnerPromotionCreateInputSchema,
    OwnerPromotionDiscountTypeEnum,
    VenuePromotionCreateRequestSchema
} from '../../../src/index.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const FIVE_DIGIT_YEAR = '20261-01-01';

const venueBody = {
    title: 'Promo',
    discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
    discountValue: 10,
    validFrom: '2026-12-01'
};

const messagesOf = (result: {
    success: boolean;
    error?: { issues: { message: string }[] };
}): string[] => (result.success ? [] : (result.error?.issues.map((i) => i.message) ?? []));

describe('promotion dates reject a 5-digit year', () => {
    it('venue request: validFrom answers a validation error, not a parsed date', () => {
        const result = VenuePromotionCreateRequestSchema.safeParse({
            ...venueBody,
            validFrom: FIVE_DIGIT_YEAR
        });
        expect(result.success).toBe(false);
        expect(messagesOf(result)).toContain('zodError.ownerPromotion.validFrom.invalidYear');
    });

    it('venue request: validUntil answers a validation error', () => {
        const result = VenuePromotionCreateRequestSchema.safeParse({
            ...venueBody,
            validUntil: FIVE_DIGIT_YEAR
        });
        expect(result.success).toBe(false);
        expect(messagesOf(result)).toContain('zodError.ownerPromotion.validUntil.invalidYear');
    });

    it('venue request: a normal calendar date still parses', () => {
        const result = VenuePromotionCreateRequestSchema.safeParse(venueBody);
        expect(messagesOf(result)).toEqual([]);
    });

    it('domain create input refuses it on both date fields', () => {
        const result = OwnerPromotionCreateInputSchema.safeParse({
            ownerId: OWNER,
            title: 'Promo',
            discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
            discountValue: 10,
            validFrom: new Date(Date.UTC(20261, 0, 1)),
            validUntil: new Date(Date.UTC(20262, 0, 1)),
            lifecycleState: 'ACTIVE'
        });
        expect(result.success).toBe(false);
        expect(messagesOf(result)).toEqual(
            expect.arrayContaining([
                'zodError.ownerPromotion.validFrom.invalidYear',
                'zodError.ownerPromotion.validUntil.invalidYear'
            ])
        );
    });

    it('http create schema refuses it', () => {
        const result = OwnerPromotionCreateHttpSchema.safeParse({
            ownerId: OWNER,
            title: 'Promo',
            discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
            discountValue: 10,
            validFrom: FIVE_DIGIT_YEAR
        });
        expect(result.success).toBe(false);
        expect(messagesOf(result)).toContain('zodError.ownerPromotion.validFrom.invalidYear');
    });
});
