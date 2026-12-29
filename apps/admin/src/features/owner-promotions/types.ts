/**
 * Owner Promotion Types
 */

import type { LifecycleStatusEnum, OwnerPromotionDiscountTypeEnum } from '@repo/schemas';

export interface OwnerPromotion {
    id: string;
    slug: string;
    ownerId: string;
    ownerExists?: boolean;
    ownerName?: string | null;
    entityName?: string | null;
    entityType: 'accommodation' | 'venue' | 'experience';
    entityId: string | null;
    title: string;
    description: string | null;
    discountType: OwnerPromotionDiscountTypeEnum;
    discountValue: number;
    minNights: number | null;
    validFrom: string;
    /** `null` for a promotion without end date. */
    validUntil: string | null;
    maxRedemptions: number | null;
    currentRedemptions: number;
    lifecycleState: LifecycleStatusEnum;
    createdAt: string;
    updatedAt: string;
}

export interface OwnerPromotionFilters {
    lifecycleState?: LifecycleStatusEnum;
    discountType?: string;
    page?: number;
    limit?: number;
}

export interface CreateOwnerPromotionInput {
    ownerId: string;
    /** The accommodation the promotion targets; absent means all of the owner's accommodations. */
    entityId?: string;
    title: string;
    description?: string;
    discountType: OwnerPromotionDiscountTypeEnum;
    discountValue: number;
    minNights?: number;
    validFrom: string;
    validUntil: string;
    maxRedemptions?: number;
    lifecycleState: LifecycleStatusEnum;
}

export interface UpdateOwnerPromotionInput
    extends Partial<Omit<CreateOwnerPromotionInput, 'validUntil'>> {
    id: string;
    /** `null` removes the end date. */
    validUntil?: string | null;
}
