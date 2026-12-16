/**
 * HOS-2705: the experience promotion target, request schemas and benefit type list.
 */
import { describe, expect, it } from 'vitest';
import {
    EXPERIENCE_PROMOTION_DISCOUNT_TYPES,
    ExperiencePromotionCreateRequestSchema,
    ExperiencePromotionUpdateRequestSchema,
    OWNER_PROMOTION_SCOPES,
    OwnerPromotionCreateInputSchema,
    OwnerPromotionDiscountTypeEnum,
    OwnerPromotionEntityTypeEnum,
    VerticalEnum
} from '../../../src/index.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const EXPERIENCE = '22222222-2222-4222-8222-222222222222';

const baseCreate = {
    ownerId: OWNER,
    title: 'Promo',
    discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
    discountValue: 10,
    validFrom: new Date('2026-12-01T00:00:00.000Z'),
    lifecycleState: 'ACTIVE'
};

/** Messages of the issues a failed parse reports. */
function messages(result: { success: boolean; error?: { issues: { message: string }[] } }) {
    return result.success ? [] : (result.error?.issues.map((issue) => issue.message) ?? []);
}

describe('experience promotion target (entityType + entityId)', () => {
    it('an experience promotion without entityId is a validation error, not a DB failure', () => {
        // Act
        const result = OwnerPromotionCreateInputSchema.safeParse({
            ...baseCreate,
            entityType: OwnerPromotionEntityTypeEnum.EXPERIENCE
        });

        // Assert
        expect(result.success).toBe(false);
        expect(messages(result)).toContain(
            'zodError.ownerPromotion.entityId.requiredForExperience'
        );
    });

    it('accepts an experience promotion with its id', () => {
        // Act
        const result = OwnerPromotionCreateInputSchema.safeParse({
            ...baseCreate,
            entityType: OwnerPromotionEntityTypeEnum.EXPERIENCE,
            entityId: EXPERIENCE
        });

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects free_night and minNights on an experience promotion', () => {
        // Act
        const freeNight = OwnerPromotionCreateInputSchema.safeParse({
            ...baseCreate,
            entityType: OwnerPromotionEntityTypeEnum.EXPERIENCE,
            entityId: EXPERIENCE,
            discountType: OwnerPromotionDiscountTypeEnum.FREE_NIGHT
        });
        const nights = OwnerPromotionCreateInputSchema.safeParse({
            ...baseCreate,
            entityType: OwnerPromotionEntityTypeEnum.EXPERIENCE,
            entityId: EXPERIENCE,
            minNights: 2
        });

        // Assert
        expect(messages(freeNight)).toContain(
            'zodError.ownerPromotion.discountType.notForExperience'
        );
        expect(messages(nights)).toContain('zodError.ownerPromotion.minNights.notForExperience');
    });

    it('the benefit types are percentage, fixed and special_offer', () => {
        expect([...EXPERIENCE_PROMOTION_DISCOUNT_TYPES]).toEqual([
            'percentage',
            'fixed',
            'special_offer'
        ]);
    });

    it('the scope registry maps experience to its vertical, with no owner-wide promotion', () => {
        // Act
        const scope = OWNER_PROMOTION_SCOPES[OwnerPromotionEntityTypeEnum.EXPERIENCE];

        // Assert
        expect(scope.vertical).toBe(VerticalEnum.EXPERIENCE);
        expect(scope.ownerWide).toBe(false);
    });
});

describe('ExperiencePromotionCreateRequestSchema', () => {
    const valid = {
        title: '20% off',
        discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
        discountValue: 20,
        validFrom: '2026-12-01'
    };

    it('accepts a percentage promotion and defaults the audience to plus', () => {
        // Act
        const result = ExperiencePromotionCreateRequestSchema.safeParse(valid);

        // Assert
        expect(result.success).toBe(true);
        expect(result.success && result.data.touristAudience).toBe('plus');
    });

    it('rejects a weekly window: it is a venue-only concept', () => {
        // Act
        const result = ExperiencePromotionCreateRequestSchema.safeParse({
            ...valid,
            window: { weekdays: [1], startTime: '10:00', endTime: '12:00' }
        });

        // Assert
        expect(result.success).toBe(false);
    });

    it('rejects owner, target and minNights in the body (strict)', () => {
        for (const extra of [
            { ownerId: OWNER },
            { entityType: 'experience' },
            { entityId: EXPERIENCE },
            { minNights: 2 },
            { maxRedemptions: 5 }
        ]) {
            expect(
                ExperiencePromotionCreateRequestSchema.safeParse({ ...valid, ...extra }).success
            ).toBe(false);
        }
    });

    it('requires the offer text of a special_offer and refuses free_night', () => {
        // Act
        const noText = ExperiencePromotionCreateRequestSchema.safeParse({
            title: '2x1',
            discountType: OwnerPromotionDiscountTypeEnum.SPECIAL_OFFER,
            validFrom: '2026-12-01'
        });
        const freeNight = ExperiencePromotionCreateRequestSchema.safeParse({
            ...valid,
            discountType: OwnerPromotionDiscountTypeEnum.FREE_NIGHT
        });

        // Assert
        expect(messages(noText)).toContain('zodError.ownerPromotion.specialOfferText.required');
        expect(freeNight.success).toBe(false);
    });
});

describe('ExperiencePromotionUpdateRequestSchema', () => {
    it('is partial: an empty body is a no-op and a pause is just a lifecycle state', () => {
        expect(ExperiencePromotionUpdateRequestSchema.safeParse({}).success).toBe(true);
        expect(
            ExperiencePromotionUpdateRequestSchema.safeParse({ lifecycleState: 'ARCHIVED' }).success
        ).toBe(true);
    });

    it('rejects a window and minNights', () => {
        expect(
            ExperiencePromotionUpdateRequestSchema.safeParse({
                window: { weekdays: [1], startTime: '10:00', endTime: '12:00' }
            }).success
        ).toBe(false);
        expect(ExperiencePromotionUpdateRequestSchema.safeParse({ minNights: 2 }).success).toBe(
            false
        );
    });
});
