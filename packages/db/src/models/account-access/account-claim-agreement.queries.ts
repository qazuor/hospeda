/**
 * Reads of the activation link of a customer with an active agreement (HOS-3371, AC-18.5).
 * The invite row is written in the transaction that queues its mail, so it is the proof that
 * the link already left.
 */
import { and, asc, eq, exists, isNull, ne, not, or } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accountClaimInvites } from '../../schemas/account-access/account_claim_invite.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { agreements } from '../../schemas/vertical/agreement.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { isUnclaimed, wentToCurrentEmail } from './account-claim-conditions.ts';

const activeAgreementOf = (db: DrizzleClient) =>
    exists(
        db
            .select({ id: agreements.id })
            .from(agreements)
            .where(and(eq(agreements.customerUserId, users.id), eq(agreements.status, 'ACTIVE')))
    );

/**
 * Unclaimed, not blocked, with an active agreement and never sent a link to its current
 * email. A cancelled invite told nothing usable; an expired one did leave.
 */
const needsLink = (db: DrizzleClient) =>
    and(
        isUnclaimed,
        or(isNull(users.banned), ne(users.banned, true)),
        activeAgreementOf(db),
        not(
            exists(
                db
                    .select({ id: accountClaimInvites.id })
                    .from(accountClaimInvites)
                    .where(
                        and(
                            eq(accountClaimInvites.userId, users.id),
                            isNull(accountClaimInvites.cancelledAt),
                            wentToCurrentEmail
                        )
                    )
            )
        )
    );

/** Activation link reads, part of `accountClaimModel`. */
export const accountClaimAgreementQueries = {
    /** Whether the account holds an `ACTIVE` agreement. */
    async hasActiveAgreement(input: { readonly userId: string }, tx?: DrizzleClient) {
        const [row] = await (tx ?? getDb())
            .select({ id: agreements.id })
            .from(agreements)
            .where(
                and(eq(agreements.customerUserId, input.userId), eq(agreements.status, 'ACTIVE'))
            )
            .limit(1);
        return row !== undefined;
    },

    /** Whether the account is still owed its first activation link. Ask it under the lock. */
    async needsActivationLink(input: { readonly userId: string }, tx: DrizzleClient) {
        const [row] = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, input.userId), needsLink(tx)))
            .limit(1);
        return row !== undefined;
    },

    /** The accounts still owed their first activation link, oldest first, however new. */
    async listUnclaimedWithActiveAgreementAndNoInvite(input: {
        readonly limit: number;
    }): Promise<readonly { readonly userId: string }[]> {
        const db = getDb();
        return db
            .select({ userId: users.id })
            .from(users)
            .where(needsLink(db))
            .orderBy(asc(users.provisionedAt), asc(users.id))
            .limit(input.limit);
    }
} as const;
