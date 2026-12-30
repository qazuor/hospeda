import {
    and,
    asc,
    coveredPeriods,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    or,
    promoCodes,
    promoRedemptionCharges,
    promoRedemptions,
    providerLinks,
    referralRefereeRedemptions,
    sql,
    subscriptions
} from '@repo/db';

/**
 * The statuses of a checkout attempt that died before it was paid (HOS-3104):
 * replaced (`ABANDONED`), cancelled by its owner or the window (`CANCELLED`,
 * `ABANDONED`), or refused on its first charge (`CHARGE_DECLINED`). A row in one
 * of these that never got a covered period moved no money.
 */
export const DEAD_ATTEMPT_STATUSES = ['ABANDONED', 'CANCELLED', 'CHARGE_DECLINED'] as const;

/**
 * The dead statuses whose preapproval is known to be cancelled at the provider
 * WITHOUT a checkout of that vertical running first (HOS-3104 review M2):
 * `ABANDONED` (S39/window expiry decided the cancellation of a never-approved
 * authorization) and `CANCELLED`. A `CHARGE_DECLINED` attempt is not one by its
 * status alone: it may hold an APPROVED preapproval Mercado Pago can still
 * charge. It becomes a source once a read saw that preapproval cancelled
 * (`provider_link.cancelled_seen_at`, HOS-4534). Without that mark only
 * `closeDeclinedAttempts`, which runs at the start of a checkout of ITS
 * vertical, confirms it, so it carries within its own vertical alone.
 */
export const CROSS_VERTICAL_CARRY_STATUSES = ['ABANDONED', 'CANCELLED'] as const;

/** A discount redemption left unused on a dead attempt, free to follow its owner. */
export interface CarriableRedemption {
    readonly redemptionId: string;
    readonly fromSubscriptionId: string;
    readonly promoCodeId: string;
    readonly code: string;
    readonly discountKind: 'PERCENTAGE' | 'FIXED';
    readonly value: number;
    readonly stackable: boolean;
    readonly usableWithAnotherActive: boolean;
    readonly initialCharges: number | null;
    readonly redeemedAt: Date;
    /** True when this redemption carries the referral program's referee discount. */
    readonly isRefereeDiscount: boolean;
}

/**
 * HOS-3104: reads the discount redemptions a user redeemed on checkout attempts
 * that died unpaid, so the next attempt in the same vertical takes them over
 * instead of losing them. A redemption qualifies only when ALL hold, read under
 * a row lock on the redemption (`FOR UPDATE`):
 *
 * - its subscription is the user's, a `PRINCIPAL` with no covered period at all, and
 *   either of `vertical` in a dead status (`DEAD_ATTEMPT_STATUSES`) or, only with
 *   `acrossVerticals`, of another vertical in `CROSS_VERTICAL_CARRY_STATUSES` or
 *   `CHARGE_DECLINED` with its preapproval seen cancelled at the provider;
 * - no charge ever spent it (no `promo_redemption_charge` row) and no writer
 *   ended it (`ended_at` NULL);
 * - its code is a `DISCOUNT` valid for `vertical` (`all_verticals` or listed).
 *
 * @param input.tx - The checkout transaction
 * @param input.userId - The buyer
 * @param input.vertical - The vertical of the new attempt
 * @param input.acrossVerticals - Also read dead attempts of OTHER verticals (the
 *   referee discount follows the referee across them), restricted to statuses
 *   whose preapproval is known cancelled
 * @returns The redemptions, oldest first
 */
export async function readCarriableRedemptions(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly vertical: string;
    readonly acrossVerticals?: boolean;
}): Promise<readonly CarriableRedemption[]> {
    const sameVertical = and(
        eq(subscriptions.vertical, input.vertical),
        inArray(subscriptions.status, [...DEAD_ATTEMPT_STATUSES])
    );
    const source = input.acrossVerticals
        ? or(
              sameVertical,
              inArray(subscriptions.status, [...CROSS_VERTICAL_CARRY_STATUSES]),
              and(
                  eq(subscriptions.status, 'CHARGE_DECLINED'),
                  sql`exists (select 1 from ${providerLinks} where ${providerLinks.subscriptionId} = ${subscriptions.id} and ${providerLinks.cancelledSeenAt} is not null)`
              )
          )
        : sameVertical;
    const rows = await input.tx
        .select({
            redemptionId: promoRedemptions.id,
            fromSubscriptionId: subscriptions.id,
            promoCodeId: promoCodes.id,
            code: promoCodes.code,
            discountKind: promoCodes.discountKind,
            value: promoCodes.value,
            stackable: promoCodes.stackable,
            usableWithAnotherActive: promoCodes.usableWithAnotherActive,
            initialCharges: promoRedemptions.initialCharges,
            redeemedAt: promoRedemptions.redeemedAt,
            refereeRowId: referralRefereeRedemptions.id
        })
        .from(promoRedemptions)
        .innerJoin(promoCodes, eq(promoCodes.id, promoRedemptions.promoCodeId))
        .innerJoin(subscriptions, eq(subscriptions.id, promoRedemptions.subscriptionId))
        .leftJoin(
            referralRefereeRedemptions,
            eq(referralRefereeRedemptions.promoRedemptionId, promoRedemptions.id)
        )
        .where(
            and(
                eq(promoRedemptions.userId, input.userId),
                eq(subscriptions.userId, input.userId),
                source,
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(promoCodes.effectKind, 'DISCOUNT'),
                or(
                    eq(promoCodes.allVerticals, true),
                    sql`${input.vertical} = any(${promoCodes.verticals})`
                ),
                isNull(promoRedemptions.endedAt),
                sql`not exists (select 1 from ${promoRedemptionCharges} where ${promoRedemptionCharges.redemptionId} = ${promoRedemptions.id})`,
                sql`not exists (select 1 from ${coveredPeriods} where ${coveredPeriods.subscriptionId} = ${subscriptions.id})`
            )
        )
        .orderBy(asc(promoRedemptions.redeemedAt), asc(promoRedemptions.id))
        .for('update', { of: promoRedemptions });

    return rows.flatMap((row) => {
        const { discountKind, value } = row;
        if ((discountKind !== 'PERCENTAGE' && discountKind !== 'FIXED') || value === null)
            return [];
        return [
            {
                redemptionId: row.redemptionId,
                fromSubscriptionId: row.fromSubscriptionId,
                promoCodeId: row.promoCodeId,
                code: row.code,
                discountKind,
                value,
                stackable: row.stackable,
                usableWithAnotherActive: row.usableWithAnotherActive,
                initialCharges: row.initialCharges,
                redeemedAt: row.redeemedAt,
                isRefereeDiscount: row.refereeRowId !== null
            }
        ];
    });
}

/**
 * Moves a carriable redemption onto the new attempt, conditional on it still
 * sitting on the dead one, and restores its counter to the charges it started
 * with. `redeemed_at` becomes `now` so the reconciliation never prices a charge
 * of the new attempt made before the move with it.
 *
 * @returns Whether this call moved it
 */
export async function carryRedemption(input: {
    readonly tx: DrizzleClient;
    readonly redemption: CarriableRedemption;
    readonly toSubscriptionId: string;
    readonly now: Date;
}): Promise<{ readonly moved: boolean }> {
    const rows = await input.tx
        .update(promoRedemptions)
        .set({
            subscriptionId: input.toSubscriptionId,
            redeemedAt: input.now,
            remainingCharges: input.redemption.initialCharges
        })
        .where(
            and(
                eq(promoRedemptions.id, input.redemption.redemptionId),
                eq(promoRedemptions.subscriptionId, input.redemption.fromSubscriptionId),
                isNull(promoRedemptions.endedAt)
            )
        )
        .returning({ id: promoRedemptions.id });
    return { moved: rows.length > 0 };
}
