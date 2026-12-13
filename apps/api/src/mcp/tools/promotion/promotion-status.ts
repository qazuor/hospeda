/**
 * @file promotion-status.ts
 * @description The one place that decides what state an owner promotion is in
 * for the assistant (HOS-2925, spec §5.2).
 *
 * Pure, with the instant injected, so the test pins every edge. "Active" means
 * the same thing the models already use (`lifecycleState = ACTIVE`, started, not
 * expired); the only addition is that an `ACTIVE` row whose `validUntil` already
 * passed counts as ended, because the hourly archive cron may not have run yet.
 */

import { LifecycleStatusEnum } from '@repo/schemas';

/** Every state the tool reports, in the order `countsByStatus` lists them. */
export const PROMOTION_STATUSES = ['active', 'scheduled', 'paused', 'draft', 'ended'] as const;

/** One of {@link PROMOTION_STATUSES}. */
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number];

/** Arguments of {@link derivePromotionStatus}. */
export interface DerivePromotionStatusArgs {
    /** The row's lifecycle state. */
    readonly lifecycleState: LifecycleStatusEnum;
    /** When the promotion starts. */
    readonly validFrom: Date;
    /** When it ends, `null` or absent for no end. */
    readonly validUntil?: Date | null;
    /** The instant to judge at. */
    readonly now: Date;
}

/**
 * Derives the assistant-facing state of a promotion.
 *
 * - `ACTIVE`, started and not expired: `active`.
 * - `ACTIVE` but `validFrom` is in the future: `scheduled`.
 * - `ARCHIVED`, or `ACTIVE` with a past `validUntil`: `ended`.
 * - `INACTIVE`: `paused`. `DRAFT`: `draft`.
 *
 * A row is valid through `validUntil` inclusive, like the models' `>= now`.
 *
 * @param args - The row's lifecycle and window, and the instant
 * @returns The state
 */
export function derivePromotionStatus(args: DerivePromotionStatusArgs): PromotionStatus {
    const { lifecycleState, validFrom, validUntil, now } = args;
    switch (lifecycleState) {
        case LifecycleStatusEnum.ACTIVE:
            if (validUntil && validUntil.getTime() < now.getTime()) {
                return 'ended';
            }
            return validFrom.getTime() > now.getTime() ? 'scheduled' : 'active';
        case LifecycleStatusEnum.INACTIVE:
            return 'paused';
        case LifecycleStatusEnum.DRAFT:
            return 'draft';
        default:
            return 'ended';
    }
}
