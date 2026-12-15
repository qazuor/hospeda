/**
 * @file referral-eligibility.reads.ts
 *
 * The two facts that decide who may refer (HOS-3058, HOS-3054 owner decision
 * D2: paying customers and users in trial, in any vertical).
 *
 * - A PAYING title is a `PRINCIPAL` subscription in a state that emits a title
 *   in coverage resolution ({@link TITLE_EMITTING_STATUSES}, shared with the
 *   Tourist VIP inheritance reader). Unlike that reader, the tourist vertical
 *   counts too: a Tourist VIP buyer is a paying customer.
 * - A RUNNING trial is a `TRIAL_ACTIVE` row whose clock has not ended, the same
 *   definition as `isTrialRunning` in `apps/api` (listing notices, pricing
 *   situation).
 */
import { TrialStatusEnum } from '@repo/schemas';
import { and, eq, gt, inArray } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { trials } from '../../schemas/trial/trial.dbschema.ts';
import { subscriptions } from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { TITLE_EMITTING_STATUSES } from '../subscription/tourist-vip.model.ts';

/** The eligibility facts of one user. */
export interface ReferralEligibilityFacts {
    /** Has a `PRINCIPAL` subscription in a title-emitting state, any vertical. */
    readonly hasPayingSubscription: boolean;
    /** Has a `TRIAL_ACTIVE` trial whose `ends_at` is after `now`, any vertical. */
    readonly hasRunningTrial: boolean;
}

/** Reads the referral eligibility facts (D2). */
export class ReferralEligibilityReader {
    /**
     * Reads both facts of one user.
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
        const [paying, trial] = await Promise.all([
            db
                .select({ id: subscriptions.id })
                .from(subscriptions)
                .where(
                    and(
                        eq(subscriptions.userId, input.userId),
                        eq(subscriptions.class, 'PRINCIPAL'),
                        inArray(subscriptions.status, [...TITLE_EMITTING_STATUSES])
                    )
                )
                .limit(1),
            db
                .select({ id: trials.id })
                .from(trials)
                .where(
                    and(
                        eq(trials.userId, input.userId),
                        eq(trials.status, TrialStatusEnum.TRIAL_ACTIVE),
                        gt(trials.endsAt, input.now)
                    )
                )
                .limit(1)
        ]);
        return { hasPayingSubscription: paying.length > 0, hasRunningTrial: trial.length > 0 };
    }
}

/** Shared instance. */
export const referralEligibilityReader = new ReferralEligibilityReader();
