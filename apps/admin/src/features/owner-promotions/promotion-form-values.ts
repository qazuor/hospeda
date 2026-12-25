import { LifecycleStatusEnum, OwnerPromotionDiscountTypeEnum } from '@repo/schemas';
import type { CreateOwnerPromotionInput, OwnerPromotion, UpdateOwnerPromotionInput } from './types';

/** `YYYY-MM-DD` of an API ISO timestamp, the only shape a date input shows. */
const toDateInput = (value: string | null | undefined): string => value?.slice(0, 10) ?? '';

/**
 * Initial values of the promotion form: the promotion being edited, or the
 * defaults of a new one.
 */
export function toPromotionFormValues({
    promotion
}: {
    readonly promotion: OwnerPromotion | null;
}): CreateOwnerPromotionInput {
    return {
        ownerId: promotion?.ownerId ?? '',
        entityId:
            promotion?.entityType === 'accommodation' && promotion.entityId
                ? promotion.entityId
                : undefined,
        title: promotion?.title ?? '',
        description: promotion?.description ?? '',
        discountType: promotion?.discountType ?? OwnerPromotionDiscountTypeEnum.PERCENTAGE,
        discountValue: promotion?.discountValue ?? 0,
        minNights: promotion?.minNights ?? undefined,
        validFrom: toDateInput(promotion?.validFrom),
        validUntil: toDateInput(promotion?.validUntil),
        maxRedemptions: promotion?.maxRedemptions ?? undefined,
        lifecycleState: promotion?.lifecycleState ?? LifecycleStatusEnum.ACTIVE
    };
}

/**
 * PATCH body holding only the fields the user changed, so an untouched value
 * (such as the time of day a date input cannot show) is never rewritten.
 * Returns `null` when nothing changed.
 */
export function toPromotionUpdateInput({
    promotion,
    values
}: {
    readonly promotion: OwnerPromotion;
    readonly values: CreateOwnerPromotionInput;
}): UpdateOwnerPromotionInput | null {
    const initial = toPromotionFormValues({ promotion });
    const changed = Object.entries(values)
        .filter(([key, value]) => value !== initial[key as keyof CreateOwnerPromotionInput])
        // An emptied end date means "no end date", which the API spells `null`.
        .map(([key, value]) => [key, key === 'validUntil' && value === '' ? null : value]);

    return changed.length === 0 ? null : { ...Object.fromEntries(changed), id: promotion.id };
}
