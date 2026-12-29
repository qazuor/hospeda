/**
 * @file referral-eligibility.reads.ts
 *
 * The facts that decide who may refer (HOS-3058, HOS-3054 owner decision
 * D2: paying customers and users in trial, in any vertical).
 *
 * - A PAYING title is a `PRINCIPAL` subscription in a state that emits a title
 *   in coverage resolution ({@link TITLE_EMITTING_STATUSES}, shared with the
 *   Tourist VIP inheritance reader). Unlike that reader, the tourist vertical
 *   counts too: a Tourist VIP buyer is a paying customer. An agreement child is
 *   `PRINCIPAL` in those same states, so it is excluded (`payment_method =
 *   'AGREEMENT'`) and reported separately as `hasAgreement` (HOS-3434).
 * - A RUNNING trial is a `TRIAL_ACTIVE` row whose clock has not ended, the same
 *   definition as `isTrialRunning` in `apps/api` (listing notices, pricing
 *   situation).
 * - An AGREEMENT is a live child: a `payment_method = 'AGREEMENT'` row in
 *   `LIVE_SUBSCRIPTION_STATUSES`. It never counts as paying, so it alone makes
 *   no one eligible (AC-13.10).
 *
 * A fourth fact covers the reward month itself: a courtesy PAUSES the referrer's `PRINCIPAL`, so
 * {@link ReferralEligibilityReader.readFacts} stops seeing a paying title for the
 * whole free month. {@link ReferralEligibilityReader.readCourtesyPauseFact} sees
 * that state (`PAUSED` plus an open `COURTESY` row in `subscription_pause`). Three
 * places read it, always for the agreement-only predicate or the referrer's own
 * view: `getMyReferrals`, the attribution of a new signup, and the reward engine,
 * to name why a month stays banked. It never makes a referrer eligible for the
 * engine: that decision keeps using `readFacts` alone, because spec §7.4 lets a
 * referral that qualifies while the referrer is paused wait.
 */
import { TrialStatusEnum } from '@repo/schemas';
import { and, eq, gt, inArray, isNull, ne } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { trials } from '../../schemas/trial/trial.dbschema.ts';
import {
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '../../schemas/vertical/subscription.dbschema.ts';
import { subscriptionPauses } from '../../schemas/vertical/subscription-pause.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { TITLE_EMITTING_STATUSES } from '../subscription/tourist-vip.model.ts';

/** The eligibility facts of one user. */
export interface ReferralEligibilityFacts {
    /** Has a `PRINCIPAL` subscription in a title-emitting state, any vertical. */
    readonly hasPayingSubscription: boolean;
    /** Has a `TRIAL_ACTIVE` trial whose `ends_at` is after `now`, any vertical. */
    readonly hasRunningTrial: boolean;
    /** Has a live AGREEMENT child (a `payment_method = 'AGREEMENT'` row in `LIVE_SUBSCRIPTION_STATUSES`). */
    readonly hasAgreement: boolean;
}

/** The courtesy-pause fact of one user; see the file header for who reads it. */
export interface ReferralCourtesyPauseFact {
    /** Has a `PAUSED` `PRINCIPAL` subscription whose open pause is a `COURTESY`, any vertical. */
    readonly hasCourtesyPausedSubscription: boolean;
}

/** Reads the referral eligibility facts (D2). */
export class ReferralEligibilityReader {
    /**
     * Reads the three facts of one user, one query after another.
     *
     * @param input.userId - The would-be referrer
     * @param input.now - The instant a trial must still be running at
     * @param input.tx - Optional transaction client
     * @returns The {@link ReferralEligibilityFacts}
     */
    async readFacts(input: {
        readonly userId: string;
        readonly now: Date;
        readonly tx?: DrizzleClient;
    }): Promise<ReferralEligibilityFacts> {
        const db = input.tx ?? getDb();
        // One after another: `tx` is a single pg client, which takes one query at a time.
        const paying = await db
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.userId, input.userId),
                    eq(subscriptions.class, 'PRINCIPAL'),
                    inArray(subscriptions.status, [...TITLE_EMITTING_STATUSES]),
                    ne(subscriptions.paymentMethod, 'AGREEMENT')
                )
            )
            .limit(1);
        const trial = await db
            .select({ id: trials.id })
            .from(trials)
            .where(
                and(
                    eq(trials.userId, input.userId),
                    eq(trials.status, TrialStatusEnum.TRIAL_ACTIVE),
                    gt(trials.endsAt, input.now)
                )
            )
            .limit(1);
        const agreement = await db
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.userId, input.userId),
                    eq(subscriptions.paymentMethod, 'AGREEMENT'),
                    inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
                )
            )
            .limit(1);
        return {
            hasPayingSubscription: paying.length > 0,
            hasRunningTrial: trial.length > 0,
            hasAgreement: agreement.length > 0
        };
    }

    /**
     * Reads whether the user's `PRINCIPAL` is paused by an open courtesy (the
     * referral reward month, or any other temporary courtesy). A pause the
     * customer asked for (`CUSTOMER_REQUEST`) does not count. The reward
     * engine reads it only to name a banked month; see the file header.
     *
     * @param input.userId - The referrer
     * @param input.tx - Optional transaction client
     * @returns The {@link ReferralCourtesyPauseFact}
     */
    async readCourtesyPauseFact(input: {
        readonly userId: string;
        readonly tx?: DrizzleClient;
    }): Promise<ReferralCourtesyPauseFact> {
        const db = input.tx ?? getDb();
        const rows = await db
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .innerJoin(
                subscriptionPauses,
                and(
                    eq(subscriptionPauses.subscriptionId, subscriptions.id),
                    isNull(subscriptionPauses.actualEndAt),
                    eq(subscriptionPauses.reason, 'COURTESY')
                )
            )
            .where(
                and(
                    eq(subscriptions.userId, input.userId),
                    eq(subscriptions.class, 'PRINCIPAL'),
                    eq(subscriptions.status, 'PAUSED')
                )
            )
            .limit(1);
        return { hasCourtesyPausedSubscription: rows.length > 0 };
    }
}

/** Shared instance. */
export const referralEligibilityReader = new ReferralEligibilityReader();
