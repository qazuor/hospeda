import { OwnerPromotionDiscountTypeEnum } from '@repo/schemas';

/**
 * i18n key of each owner promotion discount type, keyed by the value the API
 * sends and accepts.
 */
export const DISCOUNT_TYPE_LABEL_KEYS = {
    [OwnerPromotionDiscountTypeEnum.PERCENTAGE]:
        'admin-billing.ownerPromotions.discountTypes.percentage',
    [OwnerPromotionDiscountTypeEnum.FIXED]:
        'admin-billing.ownerPromotions.discountTypes.fixedAmount',
    [OwnerPromotionDiscountTypeEnum.FREE_NIGHT]:
        'admin-billing.ownerPromotions.discountTypes.freeNight',
    [OwnerPromotionDiscountTypeEnum.SPECIAL_OFFER]:
        'admin-billing.ownerPromotions.discountTypes.specialOffer'
} as const satisfies Record<OwnerPromotionDiscountTypeEnum, string>;
