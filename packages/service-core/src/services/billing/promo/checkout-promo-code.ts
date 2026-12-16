import {
    and,
    coveredPeriods,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    promoCodes,
    promoRedemptionCharges,
    promoRedemptions,
    sql,
    subscriptions
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types/index.js';
import { DEAD_ATTEMPT_STATUSES } from './carriable-redemptions.js';
import { PromoRedemptionReason } from './promo-redemption-reasons.js';
import { readPromoCode } from './redeem-discount-eligibility.js';

/**
 * HOS-3104 review M1: reads a code typed at CHECKOUT. Only a `DISCOUNT` can be
 * attached to a checkout attempt, so any other effect (a `TRIAL_EXTENSION`)
 * answers like a code that does not exist, NOT_FOUND `PROMO_CODE_NOT_FOUND`,
 * instead of reaching `readPromoCode`'s INTERNAL_ERROR invariant (a 500). The
 * same answer as an unknown code also keeps the code's existence unconfirmed.
 *
 * @param input.tx - The checkout transaction (the code row is locked `FOR UPDATE`)
 * @param input.code - The trimmed typed code
 * @param input.vertical - The vertical of the attempt
 * @returns What `readPromoCode` returns
 * @throws ServiceError NOT_FOUND `PROMO_CODE_NOT_FOUND`, plus `readPromoCode`'s refusals
 */
export async function readCheckoutPromoCode(input: {
    readonly tx: DrizzleClient;
    readonly code: string;
    readonly vertical: string;
}): Promise<Awaited<ReturnType<typeof readPromoCode>>> {
    const [row] = await input.tx
        .select({ effectKind: promoCodes.effectKind })
        .from(promoCodes)
        .where(eq(promoCodes.code, input.code))
        .limit(1);
    if (row && row.effectKind !== 'DISCOUNT')
        throw new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            PromoRedemptionReason.PROMO_CODE_NOT_FOUND,
            undefined,
            PromoRedemptionReason.PROMO_CODE_NOT_FOUND
        );
    return readPromoCode({ tx: input.tx, code: input.code, vertical: input.vertical });
}

/**
 * HOS-3104 review L2: whether the user already HOLDS this code, unused, on an
 * attempt of `vertical` that never got paid: the pending row S1 keeps or reuses,
 * or a dead attempt the new one will carry it from. Resubmitting such a code is
 * idempotent, so its availability (quota, window) is not judged again: the
 * user's own redemption counts in the quota, and the window may have closed
 * after the code was attached.
 *
 * @param input.tx - The caller's transaction
 * @param input.userId - The buyer
 * @param input.vertical - The vertical of the attempt
 * @param input.promoCodeId - The typed code
 */
export async function holdsUnusedRedemption(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly vertical: string;
    readonly promoCodeId: string;
}): Promise<boolean> {
    const [row] = await input.tx
        .select({ id: promoRedemptions.id })
        .from(promoRedemptions)
        .innerJoin(subscriptions, eq(subscriptions.id, promoRedemptions.subscriptionId))
        .where(
            and(
                eq(promoRedemptions.promoCodeId, input.promoCodeId),
                eq(promoRedemptions.userId, input.userId),
                eq(subscriptions.userId, input.userId),
                eq(subscriptions.vertical, input.vertical),
                eq(subscriptions.class, 'PRINCIPAL'),
                inArray(subscriptions.status, ['PENDING_AUTHORIZATION', ...DEAD_ATTEMPT_STATUSES]),
                isNull(promoRedemptions.endedAt),
                sql`not exists (select 1 from ${promoRedemptionCharges} where ${promoRedemptionCharges.redemptionId} = ${promoRedemptions.id})`,
                sql`not exists (select 1 from ${coveredPeriods} where ${coveredPeriods.subscriptionId} = ${subscriptions.id})`
            )
        )
        .limit(1);
    return row !== undefined;
}
