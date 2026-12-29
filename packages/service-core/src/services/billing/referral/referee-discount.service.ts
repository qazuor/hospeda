import {
    and,
    coveredPeriods,
    type DrizzleClient,
    eq,
    getDb,
    ne,
    promoCodes,
    referralPrograms,
    referralRefereeRedemptions,
    referrals,
    type SelectPromoCode,
    subscriptions
} from '@repo/db';
import type { RefereeDiscountOffer } from '@repo/schemas';
import { hasStartedAgreementChild } from '../agreement/live-agreement-child-reads.js';
import { resolvePromoCodeAvailability } from '../promo/promo-availability.js';
import { countsForReferral } from './referral-first-charge.js';

/** The `promo_code.system_purpose` of the referee discount. */
export const REFEREE_PROMO_SYSTEM_PURPOSE = 'REFERRAL_REFEREE' as const;

/** The billing cycle that gets the referee discount (owner decision, HOS-3104). */
export const REFEREE_DISCOUNT_CYCLE = 'monthly' as const;

/** The live referee discount code the program points at. */
export interface RefereeProgramCode {
    readonly promo: SelectPromoCode;
    readonly offer: RefereeDiscountOffer;
}

/**
 * Reads the referee discount the referral program offers now (HOS-3104).
 *
 * The offer is the system promo code `referral_program.referee_promo_code_id`
 * points at, when ALL of these hold: the program is enabled, the pointer is set,
 * the code is a `DISCOUNT` reserved for `REFERRAL_REFEREE`, and its availability
 * is `OPEN` (not closed, inside its window). A quota is not read here: a system
 * code has none by design, and the checkout re-checks it under the code lock.
 * Given a `vertical`, the code must also be valid for it (`all_verticals`, or
 * the vertical is listed); without one (the public offer) it is not judged.
 *
 * @param input.tx - Optional transaction
 * @param input.now - The instant the availability is judged at
 * @param input.vertical - The vertical of the attempt the code would apply to
 * @returns The code and its public offer, or `null` when there is none
 */
export async function readRefereeProgramCode(input: {
    readonly tx?: DrizzleClient;
    readonly now: Date;
    readonly vertical?: string;
}): Promise<RefereeProgramCode | null> {
    const db = input.tx ?? getDb();
    const [row] = await db
        .select({ enabled: referralPrograms.enabled, promo: promoCodes })
        .from(referralPrograms)
        .innerJoin(promoCodes, eq(promoCodes.id, referralPrograms.refereePromoCodeId))
        .where(eq(referralPrograms.id, 1))
        .limit(1);
    if (!row?.enabled) return null;
    const { promo } = row;
    if (
        promo.systemPurpose !== REFEREE_PROMO_SYSTEM_PURPOSE ||
        promo.effectKind !== 'DISCOUNT' ||
        (promo.discountKind !== 'PERCENTAGE' && promo.discountKind !== 'FIXED') ||
        promo.value === null ||
        (promo.durationKind !== 'FIRST_CHARGE' &&
            promo.durationKind !== 'N_CHARGES' &&
            promo.durationKind !== 'FOREVER')
    )
        return null;
    const availability = resolvePromoCodeAvailability({
        promo: { ...promo, totalQuota: null },
        redemptionCount: 0,
        now: input.now
    });
    if (availability !== 'OPEN') return null;
    if (
        input.vertical !== undefined &&
        !promo.allVerticals &&
        !(promo.verticals ?? []).includes(input.vertical)
    )
        return null;
    return {
        promo,
        offer: {
            discountKind: promo.discountKind,
            value: promo.value,
            durationKind: promo.durationKind,
            durationCharges: promo.durationCharges
        }
    };
}

/** Whether a user would get the referee discount on a monthly plan bought now. */
export interface RefereeEligibility {
    readonly eligible: boolean;
    /** The attributed referral, when there is one that is not voided. */
    readonly referralId: string | null;
}

/**
 * Judges the referee half of the HOS-3104 rule, independent of the plan:
 *
 * - the user is the referee of a referral that is not `VOIDED`;
 * - the user never had a paid subscription: no covered period that
 *   `countsForReferral` on any of their subscriptions. This is the reading
 *   `readHadPriorSubscription` uses to void `PRIOR_SUBSCRIBER`, so the discount
 *   and the referral never disagree on "first paid subscription". A pending
 *   attempt has no covered period, so it never counts against itself;
 * - the user has no agreement in course (HOS-3442), paid already or not. An
 *   agreement only offered does not count: its children are still pending.
 *
 * Whether the discount was already used is not judged here: a used discount
 * implies a credited payment, and an unused one moves with the attempt (see
 * `attachCheckoutPromos`). The DB enforces once per user through
 * `uq_referral_referee_redemption_user_id`.
 *
 * @param input.tx - Optional transaction
 * @param input.userId - The buyer
 */
export async function readRefereeEligibility(input: {
    readonly tx?: DrizzleClient;
    readonly userId: string;
}): Promise<RefereeEligibility> {
    const db = input.tx ?? getDb();
    const [referral] = await db
        .select({ id: referrals.id })
        .from(referrals)
        .where(and(eq(referrals.refereeUserId, input.userId), ne(referrals.status, 'VOIDED')))
        .limit(1);
    if (!referral) return { eligible: false, referralId: null };
    const [paid] = await db
        .select({ id: coveredPeriods.id })
        .from(coveredPeriods)
        .innerJoin(subscriptions, eq(subscriptions.id, coveredPeriods.subscriptionId))
        .where(and(eq(subscriptions.userId, input.userId), countsForReferral()))
        .limit(1);
    const eligible =
        !paid && !(await hasStartedAgreementChild({ tx: input.tx, userId: input.userId }));
    return { eligible, referralId: referral.id };
}

/**
 * Reads the redemption that carries the user's referee discount, if any.
 *
 * @param input.tx - The caller's transaction
 * @param input.userId - The referee
 */
export async function readRefereeRedemption(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<{ readonly promoRedemptionId: string } | null> {
    const [row] = await input.tx
        .select({ promoRedemptionId: referralRefereeRedemptions.promoRedemptionId })
        .from(referralRefereeRedemptions)
        .where(eq(referralRefereeRedemptions.userId, input.userId))
        .limit(1);
    return row ?? null;
}

/**
 * The plans/checkout island's read (`GET /protected/referrals/referee-discount`):
 * the offer, and whether this user gets it on a monthly plan bought now.
 *
 * @param input.userId - The signed-in user
 * @param input.now - The instant the code availability is judged at
 */
export async function readMyRefereeDiscount(input: {
    readonly userId: string;
    readonly now: Date;
}): Promise<{ readonly eligible: boolean; readonly offer: RefereeDiscountOffer | null }> {
    const code = await readRefereeProgramCode({ now: input.now });
    if (!code) return { eligible: false, offer: null };
    const { eligible } = await readRefereeEligibility({ userId: input.userId });
    return { eligible, offer: code.offer };
}
