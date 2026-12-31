/**
 * Reads of the activation link of a customer with an active agreement (HOS-3371, AC-18.5).
 * The invite row is written in the transaction that queues its mail, so it is the proof that
 * the link already left.
 */
import { and, asc, desc, eq, exists, gt, gte, isNull, min, ne, not, or, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accountClaimInvites } from '../../schemas/account-access/account_claim_invite.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { agreements, agreementVersions } from '../../schemas/vertical/agreement.dbschema.ts';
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
 * When the active agreement of the account was FIRST activated: the earliest among its
 * versions, so that a later change of terms does not move it. Only one agreement per customer
 * can be `ACTIVE`; were there more, the most recently activated one counts.
 */
const firstActivationOf = (db: DrizzleClient) =>
    db
        .select({ at: min(agreementVersions.activatedAt) })
        .from(agreementVersions)
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .where(and(eq(agreements.customerUserId, users.id), eq(agreements.status, 'ACTIVE')))
        .groupBy(agreements.id)
        .orderBy(desc(min(agreementVersions.activatedAt)))
        .limit(1);

/**
 * Unclaimed, not blocked, with an active agreement and owed a link at its current email. A
 * link counts as sent when it is not cancelled and it still works, or it was created from the
 * activation on: one that expired before the customer paid is sent again, the one the
 * activation sent is not repeated when it expires.
 */
const needsLink = (db: DrizzleClient, now: Date) =>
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
                            wentToCurrentEmail,
                            or(
                                gt(accountClaimInvites.expiresAt, now),
                                gte(accountClaimInvites.createdAt, sql`(${firstActivationOf(db)})`)
                            )
                        )
                    )
            )
        )
    );

/** One agreement of an account, with what tells whether it closed or started giving service. */
export interface ClaimAgreement {
    readonly id: string;
    readonly status: string;
    readonly endedAt: Date | null;
    /** When it was first activated; `null` when it never was. */
    readonly firstActivatedAt: Date | null;
}

/** Agreement reads of the account claim, part of `accountClaimModel`. */
export const accountClaimAgreementQueries = {
    /** Every agreement of the account. Ask it under the customer's lock. */
    async listClaimAgreements(
        input: { readonly userId: string },
        tx?: DrizzleClient
    ): Promise<readonly ClaimAgreement[]> {
        return (tx ?? getDb())
            .select({
                id: agreements.id,
                status: agreements.status,
                endedAt: agreements.endedAt,
                firstActivatedAt: min(agreementVersions.activatedAt)
            })
            .from(agreements)
            .leftJoin(agreementVersions, eq(agreementVersions.agreementId, agreements.id))
            .where(eq(agreements.customerUserId, input.userId))
            .groupBy(agreements.id)
            .orderBy(asc(agreements.createdAt), asc(agreements.id));
    },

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

    /** Whether the account is still owed its activation link. Ask it under the lock. */
    async needsActivationLink(
        input: { readonly userId: string; readonly now: Date },
        tx: DrizzleClient
    ) {
        const [row] = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, input.userId), needsLink(tx, input.now)))
            .limit(1);
        return row !== undefined;
    },

    /** The accounts still owed their activation link, oldest first, however new. */
    async listUnclaimedWithActiveAgreementAndNoInvite(input: {
        readonly limit: number;
        readonly now: Date;
    }): Promise<readonly { readonly userId: string }[]> {
        const db = getDb();
        return db
            .select({ userId: users.id })
            .from(users)
            .where(needsLink(db, input.now))
            .orderBy(asc(users.provisionedAt), asc(users.id))
            .limit(input.limit);
    }
} as const;
