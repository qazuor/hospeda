/**
 * @file referral.model.ts
 *
 * Model for `referral` (HOS-3055, spec §8): one row per referee. There is no
 * soft delete: a referral ends as `VOIDED`, never deleted.
 */
import { BaseModelImpl } from '../../base/base.model.ts';
import type { SelectReferral } from '../../schemas/vertical/referral.dbschema.ts';
import { referrals } from '../../schemas/vertical/referral.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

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
}

/** Shared instance. */
export const referralModel = new ReferralModel();
