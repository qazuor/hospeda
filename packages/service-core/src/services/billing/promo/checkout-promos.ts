import {
    and,
    type DrizzleClient,
    eq,
    promoRedemptions,
    referralRefereeRedemptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types/index.js';
import { extractPostgresErrorCause } from '../../../utils/index.js';
import {
    REFEREE_DISCOUNT_CYCLE,
    readRefereeEligibility,
    readRefereeProgramCode,
    readRefereeRedemption
} from '../referral/referee-discount.service.js';
import {
    type CarriableRedemption,
    carryRedemption,
    readCarriableRedemptions
} from './carriable-redemptions.js';
import { readCheckoutPromoCode } from './checkout-promo-code.js';
import { readLivePromos } from './live-promos.js';
import { assertPromoCodeAvailable } from './promo-availability.js';
import { composePromoAmount, type PromoDiscount } from './promo-composition.js';
import { PromoRedemptionReason } from './promo-redemption-reasons.js';
import { PROVIDER_AMOUNT_FLOOR_MINOR } from './provider-amount-floor.js';

const logger = createLogger('checkout-promos');

/** Where a promo attached at checkout came from. */
export type CheckoutPromoSource = 'CARRIED' | 'REFERRAL' | 'TYPED';

/** One promo attached to the new attempt. */
export interface AttachedCheckoutPromo {
    readonly redemptionId: string;
    readonly code: string;
    readonly source: CheckoutPromoSource;
}

/** The anchored billing option of the new attempt. */
export interface CheckoutOption {
    readonly amount: number;
    readonly currency: string;
    readonly cycle: string;
}

/** A promo the composition is judging, before anything is written. */
interface Candidate extends PromoDiscount {
    readonly stackable: boolean;
    readonly usableWithAnotherActive: boolean;
}

function fail(reason: string, code: ServiceErrorCode): never {
    throw new ServiceError(code, reason, undefined, reason);
}

/** Charges a fresh redemption starts with: FIRST_CHARGE 1, N_CHARGES n, FOREVER unlimited. */
export function redemptionCharges(input: {
    readonly durationKind: 'FIRST_CHARGE' | 'N_CHARGES' | 'FOREVER';
    readonly durationCharges: number | null;
}): { readonly charges: number | null } {
    if (input.durationKind === 'FIRST_CHARGE') return { charges: 1 };
    if (input.durationKind === 'N_CHARGES') return { charges: input.durationCharges };
    return { charges: null };
}

/**
 * The existing combination rule (`redeemDiscountCode`, AC:B9b): a newcomer joins
 * live promos only when it is usable with another active promo, it is stackable,
 * and every live promo is stackable. With nothing live, anything joins.
 */
export function isCombinable(input: {
    readonly live: readonly Pick<Candidate, 'stackable'>[];
    readonly newcomer: Pick<Candidate, 'stackable' | 'usableWithAnotherActive'>;
}): boolean {
    if (input.live.length === 0) return true;
    return (
        input.newcomer.usableWithAnotherActive &&
        input.newcomer.stackable &&
        input.live.every((item) => item.stackable)
    );
}

/** Whether `live` plus `newcomer` still meets Mercado Pago's floor on `listAmountMinor`. */
function meetsFloor(input: {
    readonly listAmountMinor: number;
    readonly promos: readonly PromoDiscount[];
}): boolean {
    const { amountMinor } = composePromoAmount({
        listAmountMinor: input.listAmountMinor,
        promos: input.promos.map(({ discountKind, value }) => ({ discountKind, value }))
    });
    return amountMinor >= PROVIDER_AMOUNT_FLOOR_MINOR;
}

/**
 * HOS-3104: attaches the promos of a new checkout attempt, inside the SAME
 * transaction that created its pending subscription, so the preapproval S1
 * creates next already carries the discounted amount (`authorizePendingSubscription`
 * prices it with the expected-amount policy, which composes the live promos).
 *
 * Order and rules (the first ones are the system's, the last one is the person's):
 *
 * 1. **Carried**: redemptions the user left unused on a dead attempt of the same
 *    vertical move to this one (`readCarriableRedemptions`). A carried referee
 *    discount follows only to a monthly plan; otherwise it stays where it is,
 *    still unused.
 * 2. **Referral**: an attributed referee with no paid subscription, buying a
 *    monthly plan, gets the code the program points at, once per user
 *    (`uq_referral_referee_redemption_user_id`).
 * 3. **Typed**: the code the person entered, validated like any discount code.
 *
 * Every newcomer goes through the existing combination rule and the provider
 * floor against what is already attached, and the option must be in ARS. On a
 * row that already holds promos (the pending row S1 keeps after a rejected
 * creation, HOS-3104 review H1), "already attached" starts with that row's live
 * promos, because `authorizePendingSubscription` composes ALL of them. A typed
 * code the row already holds is idempotent: nothing is judged or written. A
 * system promo that fails any of them is skipped silently (nobody asked for it);
 * a typed one is refused with its reason, which rolls the attempt back.
 *
 * @throws ServiceError for the typed code: NOT_FOUND `PROMO_CODE_NOT_FOUND`
 *   (unknown or system code), VALIDATION_ERROR `PROMO_CODE_NOT_FOR_VERTICAL` |
 *   `PROMO_CODE_NOT_AVAILABLE` | `PROMO_UNSUPPORTED_CURRENCY` |
 *   `PROMO_BELOW_PROVIDER_MINIMUM`, ALREADY_EXISTS `PROMO_CODE_ALREADY_REDEEMED` |
 *   `PROMO_NOT_COMBINABLE`.
 */
export async function attachCheckoutPromos(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly subscriptionId: string;
    readonly vertical: string;
    readonly option: CheckoutOption;
    readonly typedCode?: string;
    readonly now: Date;
}): Promise<{ readonly attached: readonly AttachedCheckoutPromo[] }> {
    const { tx, option, now } = input;
    const typedCode = input.typedCode?.trim() || undefined;
    const typed = typedCode
        ? await readCheckoutPromoCode({ tx, code: typedCode, vertical: input.vertical })
        : null;
    const isArs = option.currency === 'ARS';
    if (typed && !isArs)
        fail(PromoRedemptionReason.PROMO_UNSUPPORTED_CURRENCY, ServiceErrorCode.VALIDATION_ERROR);
    if (!isArs) return { attached: [] };

    const isMonthly = option.cycle === REFEREE_DISCOUNT_CYCLE;
    // H1: the row's own live promos are part of what every newcomer must fit with.
    const held = await readLivePromos({ subscriptionId: input.subscriptionId, executor: tx });
    const accepted: Candidate[] = [...held];
    const heldCodeIds = new Set(held.map((promo) => promo.promoCodeId));
    const attached: AttachedCheckoutPromo[] = [];
    const fits = (candidate: Candidate): boolean =>
        isCombinable({ live: accepted, newcomer: candidate }) &&
        meetsFloor({ listAmountMinor: option.amount, promos: [...accepted, candidate] });
    const carry = async (redemption: CarriableRedemption): Promise<void> => {
        await moveOrThrow({ tx, redemption, toSubscriptionId: input.subscriptionId, now });
        accepted.push(redemption);
        attached.push({
            redemptionId: redemption.redemptionId,
            code: redemption.code,
            source: 'CARRIED'
        });
    };

    // 1. Carried: the user's codes from dead attempts of this vertical. The
    // referee discount is handled in step 2, because it follows across verticals.
    const carriable = await readCarriableRedemptions({
        tx,
        userId: input.userId,
        vertical: input.vertical
    });
    const carriedCodeIds = new Set<string>();
    for (const redemption of carriable) {
        if (redemption.isRefereeDiscount || !fits(redemption)) continue;
        await carry(redemption);
        carriedCodeIds.add(redemption.promoCodeId);
    }

    // 2. Referral: only on a monthly plan; a held-but-unused one is carried over.
    if (isMonthly) {
        const referee = await readRefereeOffering({
            tx,
            userId: input.userId,
            vertical: input.vertical,
            now
        });
        if (referee.kind === 'CARRY' && fits(referee.redemption)) await carry(referee.redemption);
        if (referee.kind === 'NEW' && fits(referee.candidate)) {
            const redemptionId = await insertRefereeRedemption({
                tx,
                userId: input.userId,
                subscriptionId: input.subscriptionId,
                referralId: referee.referralId,
                promoCodeId: referee.candidate.promoCodeId,
                charges: referee.candidate.charges,
                now
            });
            if (redemptionId) {
                accepted.push(referee.candidate);
                attached.push({ redemptionId, code: referee.candidate.code, source: 'REFERRAL' });
            }
        }
    }

    // 3. Typed. A code the row holds or that was just carried is already there (L2).
    if (typed && !carriedCodeIds.has(typed.id) && !heldCodeIds.has(typed.id)) {
        const [existing] = await tx
            .select({ id: promoRedemptions.id })
            .from(promoRedemptions)
            .where(
                and(
                    eq(promoRedemptions.promoCodeId, typed.id),
                    eq(promoRedemptions.userId, input.userId)
                )
            )
            .limit(1);
        if (existing)
            fail(
                PromoRedemptionReason.PROMO_CODE_ALREADY_REDEEMED,
                ServiceErrorCode.ALREADY_EXISTS
            );
        await assertPromoCodeAvailable({ tx, promo: typed, now });
        const candidate = {
            discountKind: typed.discountKind,
            value: typed.value,
            stackable: typed.stackable,
            usableWithAnotherActive: typed.usableWithAnotherActive
        };
        if (!isCombinable({ live: accepted, newcomer: candidate }))
            fail(PromoRedemptionReason.PROMO_NOT_COMBINABLE, ServiceErrorCode.ALREADY_EXISTS);
        if (!meetsFloor({ listAmountMinor: option.amount, promos: [...accepted, candidate] }))
            fail(
                PromoRedemptionReason.PROMO_BELOW_PROVIDER_MINIMUM,
                ServiceErrorCode.VALIDATION_ERROR
            );
        accepted.push(candidate);
        const { charges } = redemptionCharges(typed);
        const redemptionId = await insertRedemption({
            tx,
            promoCodeId: typed.id,
            userId: input.userId,
            subscriptionId: input.subscriptionId,
            charges,
            now
        });
        attached.push({ redemptionId, code: typed.code, source: 'TYPED' });
    }

    if (attached.length > 0)
        logger.info(
            { userId: input.userId, subscriptionId: input.subscriptionId, attached },
            'Checkout promos attached to the pending attempt'
        );
    return { attached };
}

async function moveOrThrow(input: {
    readonly tx: DrizzleClient;
    readonly redemption: CarriableRedemption;
    readonly toSubscriptionId: string;
    readonly now: Date;
}): Promise<void> {
    const { moved } = await carryRedemption(input);
    // The row was read under FOR UPDATE in this transaction, so it cannot have moved.
    if (!moved)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'A carried promo redemption moved under its lock'
        );
}

/** Inserts a fresh redemption on the new attempt and returns its id. */
async function insertRedemption(input: {
    readonly tx: DrizzleClient;
    readonly promoCodeId: string;
    readonly userId: string;
    readonly subscriptionId: string;
    readonly charges: number | null;
    readonly now: Date;
}): Promise<string> {
    try {
        const [row] = await input.tx.transaction(async (savepoint) =>
            savepoint
                .insert(promoRedemptions)
                .values({
                    promoCodeId: input.promoCodeId,
                    userId: input.userId,
                    subscriptionId: input.subscriptionId,
                    redeemedAt: input.now,
                    remainingCharges: input.charges,
                    // HOS-2352: the ledger covers this redemption from its first charge.
                    initialCharges: input.charges
                })
                .returning({ id: promoRedemptions.id })
        );
        if (!row) throw new Error('Promo redemption insert returned no row');
        return row.id;
    } catch (error) {
        if (extractPostgresErrorCause(error)?.code === '23505')
            fail(
                PromoRedemptionReason.PROMO_CODE_ALREADY_REDEEMED,
                ServiceErrorCode.ALREADY_EXISTS
            );
        throw error;
    }
}

/** What step 2 does for this user. */
type RefereeOffering =
    | { readonly kind: 'NONE' }
    | { readonly kind: 'CARRY'; readonly redemption: CarriableRedemption }
    | {
          readonly kind: 'NEW';
          readonly referralId: string;
          readonly candidate: Candidate & {
              readonly promoCodeId: string;
              readonly code: string;
              readonly charges: number | null;
          };
      };

/**
 * Step 2's decision: nothing, carry the referee discount the user left unused on
 * a dead attempt (of any vertical whose preapproval is known cancelled), or redeem the program's code for the first
 * time. Once held, a referee discount is never redeemed again (once per user,
 * ever): when it is spent or parked on a live attempt, the answer is nothing.
 */
async function readRefereeOffering(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly vertical: string;
    readonly now: Date;
}): Promise<RefereeOffering> {
    const { tx } = input;
    const { eligible, referralId } = await readRefereeEligibility({ tx, userId: input.userId });
    if (!eligible || !referralId) return { kind: 'NONE' };
    const held = await readRefereeRedemption({ tx, userId: input.userId });
    if (held) {
        // M2: from another vertical only off an attempt whose preapproval is known cancelled.
        const carriable = await readCarriableRedemptions({
            tx,
            userId: input.userId,
            vertical: input.vertical,
            acrossVerticals: true
        });
        const redemption = carriable.find((item) => item.redemptionId === held.promoRedemptionId);
        return redemption ? { kind: 'CARRY', redemption } : { kind: 'NONE' };
    }
    const code = await readRefereeProgramCode({ tx, now: input.now, vertical: input.vertical });
    if (!code) return { kind: 'NONE' };
    return {
        kind: 'NEW',
        referralId,
        candidate: {
            discountKind: code.offer.discountKind,
            value: code.offer.value,
            stackable: code.promo.stackable,
            usableWithAnotherActive: code.promo.usableWithAnotherActive,
            promoCodeId: code.promo.id,
            code: code.promo.code,
            charges: redemptionCharges(code.offer).charges
        }
    };
}

/**
 * Inserts the referee discount and its once-per-user record in one savepoint.
 * A race lost on a unique key (a concurrent checkout of the same user) inserts
 * nothing and returns `null`.
 */
async function insertRefereeRedemption(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly subscriptionId: string;
    readonly referralId: string;
    readonly promoCodeId: string;
    readonly charges: number | null;
    readonly now: Date;
}): Promise<string | null> {
    try {
        return await input.tx.transaction(async (savepoint) => {
            const [redemption] = await savepoint
                .insert(promoRedemptions)
                .values({
                    promoCodeId: input.promoCodeId,
                    userId: input.userId,
                    subscriptionId: input.subscriptionId,
                    redeemedAt: input.now,
                    remainingCharges: input.charges,
                    initialCharges: input.charges
                })
                .returning({ id: promoRedemptions.id });
            if (!redemption) throw new Error('Promo redemption insert returned no row');
            await savepoint.insert(referralRefereeRedemptions).values({
                userId: input.userId,
                referralId: input.referralId,
                promoRedemptionId: redemption.id
            });
            return redemption.id;
        });
    } catch (error) {
        if (extractPostgresErrorCause(error)?.code !== '23505') throw error;
        logger.info(
            { userId: input.userId, subscriptionId: input.subscriptionId },
            'Referee discount already held; not attached'
        );
        return null;
    }
}
