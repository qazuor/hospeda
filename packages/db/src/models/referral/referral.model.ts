/**
 * @file referral.model.ts
 *
 * Model for `referral` (HOS-3055, spec §8): one row per referee. There is no
 * soft delete: a referral ends as `VOIDED`, never deleted.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { SelectReferral } from '../../schemas/vertical/referral.dbschema.ts';
import { referralRewards, referrals } from '../../schemas/vertical/referral.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * One referral of a referrer, with its reward (if any) and the referee's
 * stored first name — never the email or the surname (HOS-3058).
 */
export interface ReferrerReferralRow {
    readonly id: string;
    readonly status: string;
    readonly createdAt: Date;
    readonly qualifiedAt: Date | null;
    /** The referee's first credited charge (the move to `QUALIFYING`). */
    readonly firstChargeAt: Date | null;
    /** When the referral became `REWARDED`. */
    readonly rewardedAt: Date | null;
    /** `users.first_name` of the referee; the caller masks it before showing it. */
    readonly refereeFirstName: string | null;
    readonly rewardKind: string | null;
    readonly rewardStatus: string | null;
    readonly rewardMonths: number | null;
    readonly rewardCreatedAt: Date | null;
    /** When the reward was applied (`APPLIED`). */
    readonly rewardAppliedAt: Date | null;
}

/** Model for referrals. */
export class ReferralModel extends BaseModelImpl<SelectReferral> {
    protected table = referrals;
    public entityName = 'referral';

    protected getTableName(): string {
        return 'referrals';
    }

    /**
     * Finds the referral of one referee (at most one, `uq_referral_referee_user_id`).
     *
     * @param input.refereeUserId - The referred user
     * @param input.tx - Optional transaction client
     * @returns The referral, or `null` when the user was not referred
     */
    async findByRefereeUserId(input: {
        readonly refereeUserId: string;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly referral: SelectReferral | null }> {
        return { referral: await this.findOne({ refereeUserId: input.refereeUserId }, input.tx) };
    }

    /**
     * Records a fresh `SIGNED_UP` referral unless the referee already has one.
     * A single `ON CONFLICT (referee_user_id) DO NOTHING`, so two concurrent
     * signups of the same referee never raise and at most one row is written
     * (HOS-3056).
     *
     * @param input.referrerUserId - The owner of the code
     * @param input.refereeUserId - The user who signed up
     * @param input.code - The code the referee arrived with (normalised)
     * @param input.tx - Optional transaction client
     * @returns The inserted row, or `null` when the referee was already referred
     */
    async insertSignedUpIfAbsent(input: {
        readonly referrerUserId: string;
        readonly refereeUserId: string;
        readonly code: string;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly referral: SelectReferral | null }> {
        const rows = await this.getClient(input.tx)
            .insert(referrals)
            .values({
                referrerUserId: input.referrerUserId,
                refereeUserId: input.refereeUserId,
                code: input.code,
                status: 'SIGNED_UP'
            })
            .onConflictDoNothing({ target: referrals.refereeUserId })
            .returning();
        return { referral: rows[0] ?? null };
    }

    /**
     * Lists every referral of one referrer, newest first, each with its reward
     * and the referee's first name (HOS-3058, spec §7.5). Selects no email or
     * surname column, so neither can leak through this read. A soft-deleted
     * referee still lists, with no name (`refereeFirstName: null`).
     *
     * @param input.referrerUserId - The owner of the code
     * @param input.tx - Optional transaction client
     * @returns The `rows`
     */
    async listForReferrer(input: {
        readonly referrerUserId: string;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly rows: readonly ReferrerReferralRow[] }> {
        const rows = await this.getClient(input.tx)
            .select({
                id: referrals.id,
                status: referrals.status,
                createdAt: referrals.createdAt,
                qualifiedAt: referrals.qualifiedAt,
                firstChargeAt: referrals.firstChargeAt,
                rewardedAt: referrals.rewardedAt,
                refereeFirstName: users.firstName,
                rewardKind: referralRewards.kind,
                rewardStatus: referralRewards.status,
                rewardMonths: referralRewards.months,
                rewardCreatedAt: referralRewards.createdAt,
                rewardAppliedAt: referralRewards.appliedAt
            })
            .from(referrals)
            .leftJoin(users, and(eq(users.id, referrals.refereeUserId), isNull(users.deletedAt)))
            .leftJoin(referralRewards, eq(referralRewards.referralId, referrals.id))
            .where(eq(referrals.referrerUserId, input.referrerUserId))
            .orderBy(desc(referrals.createdAt), desc(referrals.id));
        return { rows };
    }
}

/** Shared instance. */
export const referralModel = new ReferralModel();
