/**
 * @file referral-code.model.ts
 *
 * Model for `referral_code` (HOS-3055, spec §8): one opaque code per referrer.
 * There is no soft delete: a code is stable for the life of the account.
 */
import { eq } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { SelectReferralCode } from '../../schemas/vertical/referral.dbschema.ts';
import { referralCodes } from '../../schemas/vertical/referral.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** What a referral decision needs to know about a code's owner (HOS-3056). */
export interface ReferralCodeOwnerStatus {
    readonly deletedAt: Date | null;
    readonly banned: boolean | null;
    readonly banExpires: Date | null;
}

/** Model for referral codes. */
export class ReferralCodeModel extends BaseModelImpl<SelectReferralCode> {
    protected table = referralCodes;
    public entityName = 'referral_code';

    protected getTableName(): string {
        return 'referralCodes';
    }

    /**
     * Finds the code of one user.
     *
     * @param input.userId - The referrer
     * @param input.tx - Optional transaction client
     * @returns The code row, or `null` when the user has none yet
     */
    async findByUserId(input: { readonly userId: string; readonly tx?: DrizzleClient }): Promise<{
        readonly referralCode: SelectReferralCode | null;
    }> {
        return { referralCode: await this.findOne({ userId: input.userId }, input.tx) };
    }

    /**
     * Finds the row that owns a code. The code is matched exactly as stored
     * (uppercase); normalise input with `ReferralCodeValueSchema` first.
     *
     * @param input.code - The stored code
     * @param input.tx - Optional transaction client
     * @returns The code row, or `null` when no user owns it
     */
    async findByCode(input: { readonly code: string; readonly tx?: DrizzleClient }): Promise<{
        readonly referralCode: SelectReferralCode | null;
    }> {
        return { referralCode: await this.findOne({ code: input.code }, input.tx) };
    }

    /**
     * Finds the row that owns a code together with the owner's account status
     * (soft delete and ban), in one query. Match rules as {@link findByCode}.
     *
     * @param input.code - The stored code
     * @param input.tx - Optional transaction client
     * @returns The code row and its `owner`, or both `null` when nobody owns it
     */
    async findByCodeWithOwner(input: {
        readonly code: string;
        readonly tx?: DrizzleClient;
    }): Promise<{
        readonly referralCode: SelectReferralCode | null;
        readonly owner: ReferralCodeOwnerStatus | null;
    }> {
        const rows = await this.getClient(input.tx)
            .select({
                referralCode: referralCodes,
                deletedAt: users.deletedAt,
                banned: users.banned,
                banExpires: users.banExpires
            })
            .from(referralCodes)
            .innerJoin(users, eq(users.id, referralCodes.userId))
            .where(eq(referralCodes.code, input.code))
            .limit(1);
        const row = rows[0];
        if (!row) {
            return { referralCode: null, owner: null };
        }
        return {
            referralCode: row.referralCode,
            owner: { deletedAt: row.deletedAt, banned: row.banned, banExpires: row.banExpires }
        };
    }

    /**
     * Inserts a code for a user unless it would break a unique rule
     * (`uq_referral_code_user_id` or `uq_referral_code_code`). The insert is a
     * single `ON CONFLICT DO NOTHING`, so two concurrent callers never raise:
     * the loser gets `null` and tells the two cases apart by re-reading the
     * user's code (HOS-3056).
     *
     * @param input.userId - The referrer
     * @param input.code - The already-normalised code to store
     * @param input.tx - Optional transaction client
     * @returns The inserted row, or `null` when a unique rule refused it
     */
    async insertIfAbsent(input: {
        readonly userId: string;
        readonly code: string;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly referralCode: SelectReferralCode | null }> {
        const rows = await this.getClient(input.tx)
            .insert(referralCodes)
            .values({ userId: input.userId, code: input.code })
            .onConflictDoNothing()
            .returning();
        return { referralCode: rows[0] ?? null };
    }
}

/** Shared instance. */
export const referralCodeModel = new ReferralCodeModel();
