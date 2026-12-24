/**
 * Reads and writes of `account_access_grant` (HOS-354 §6.2): who may enter whose account.
 *
 * It decides nothing: which state may follow which lives in the service. Every state change
 * is conditional on the state it leaves, so two managers acting at once cannot both win.
 */
import { and, count, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '../../client.ts';
import {
    type AccountAccessGrantOrigin,
    type AccountAccessGrantStatus,
    accountAccessGrants
} from '../../schemas/account-access/account_access_grant.dbschema.ts';
import { accountClaimInvites } from '../../schemas/account-access/account_claim_invite.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** One grant row. */
export type AccountAccessGrantRow = typeof accountAccessGrants.$inferSelect;

/** An account as the access flow needs it. */
export interface AccountAccessUser {
    readonly id: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly deletedAt: Date | null;
    readonly banned: boolean | null;
    readonly banExpires: Date | null;
    readonly isSystemAccount: boolean;
    /** Set when an operator created the account. */
    readonly provisionedAt: Date | null;
    /** Set when the customer claimed it. */
    readonly claimedAt: Date | null;
}

/** A grant with the people it names, for the managers' list. */
export interface AccountAccessGrantListItem {
    readonly id: string;
    readonly status: AccountAccessGrantStatus;
    readonly origin: AccountAccessGrantOrigin;
    readonly reason: string;
    readonly requestedEmail: string;
    readonly createdAt: Date;
    readonly decidedAt: Date | null;
    readonly expiresAt: Date | null;
    readonly subjectUserId: string | null;
    readonly subjectName: string | null;
    /** Whether the account waits for its customer to claim it. */
    readonly subjectUnclaimed: boolean;
    /** When the live claim link was created. */
    readonly invitedAt: Date | null;
    readonly granteeUserId: string;
    readonly granteeName: string | null;
    readonly granteeEmail: string;
}

const accountColumns = {
    id: users.id,
    email: users.email,
    displayName: users.displayName,
    deletedAt: users.deletedAt,
    banned: users.banned,
    banExpires: users.banExpires,
    isSystemAccount: users.isSystemAccount,
    provisionedAt: users.provisionedAt,
    claimedAt: users.claimedAt
} as const;

const clientOf = (tx?: DrizzleClient): DrizzleClient => tx ?? getDb();

/** Condition of a grant that lets its holder in at `now`. */
const isLive = (now: Date) =>
    and(
        eq(accountAccessGrants.status, 'APPROVED'),
        or(isNull(accountAccessGrants.expiresAt), gt(accountAccessGrants.expiresAt, now))
    );

/** Access grants. */
export const accountAccessGrantModel = {
    /** The account with that exact email (Better Auth stores it lowercased), whatever its state. */
    async findAccountByEmail(
        input: { readonly email: string },
        tx?: DrizzleClient
    ): Promise<AccountAccessUser | null> {
        const [row] = await clientOf(tx)
            .select(accountColumns)
            .from(users)
            .where(eq(users.email, input.email.trim().toLowerCase()))
            .limit(1);
        return row ?? null;
    },

    /** The account with that id, whatever its state. */
    async findAccountById(
        input: { readonly id: string },
        tx?: DrizzleClient
    ): Promise<AccountAccessUser | null> {
        const [row] = await clientOf(tx)
            .select(accountColumns)
            .from(users)
            .where(eq(users.id, input.id))
            .limit(1);
        return row ?? null;
    },

    /**
     * Stores a request. A second pending request for the same email changes nothing.
     *
     * @returns The new row, or `null` when one was already pending.
     */
    async createRequest(
        input: {
            readonly granteeUserId: string;
            readonly subjectUserId: string | null;
            readonly requestedEmail: string;
            readonly reason: string;
        },
        tx?: DrizzleClient
    ): Promise<AccountAccessGrantRow | null> {
        const [row] = await clientOf(tx)
            .insert(accountAccessGrants)
            .values({ ...input, origin: 'REQUESTED', status: 'PENDING' })
            .onConflictDoNothing()
            .returning();
        return row ?? null;
    },

    /** Stores an access that is approved from the start (assigned, or by creating the account). */
    async createApproved(
        input: {
            readonly granteeUserId: string;
            readonly subjectUserId: string;
            readonly requestedEmail: string;
            readonly reason: string;
            readonly origin: Exclude<AccountAccessGrantOrigin, 'REQUESTED'>;
            readonly decidedById: string;
            readonly expiresAt: Date | null;
            readonly now: Date;
        },
        tx: DrizzleClient
    ): Promise<AccountAccessGrantRow> {
        const { now, ...values } = input;
        const [row] = await tx
            .insert(accountAccessGrants)
            .values({ ...values, status: 'APPROVED', decidedAt: now })
            .returning();
        if (!row) throw new Error('account_access_grant insert returned no row');
        return row;
    },

    /** One grant by id. */
    async findById(
        input: { readonly id: string },
        tx?: DrizzleClient
    ): Promise<AccountAccessGrantRow | null> {
        const [row] = await clientOf(tx)
            .select()
            .from(accountAccessGrants)
            .where(eq(accountAccessGrants.id, input.id))
            .limit(1);
        return row ?? null;
    },

    /** The grant that lets `granteeUserId` into `subjectUserId` right now, if any. */
    async findLive(
        input: {
            readonly granteeUserId: string;
            readonly subjectUserId: string;
            readonly now: Date;
        },
        tx?: DrizzleClient
    ): Promise<AccountAccessGrantRow | null> {
        const [row] = await clientOf(tx)
            .select()
            .from(accountAccessGrants)
            .where(
                and(
                    eq(accountAccessGrants.granteeUserId, input.granteeUserId),
                    eq(accountAccessGrants.subjectUserId, input.subjectUserId),
                    isLive(input.now)
                )
            )
            .limit(1);
        return row ?? null;
    },

    /** The live grant an operator holds for the email they asked for, if any. */
    async findLiveByEmail(
        input: { readonly granteeUserId: string; readonly email: string; readonly now: Date },
        tx?: DrizzleClient
    ): Promise<AccountAccessGrantRow | null> {
        const [row] = await clientOf(tx)
            .select()
            .from(accountAccessGrants)
            .where(
                and(
                    eq(accountAccessGrants.granteeUserId, input.granteeUserId),
                    eq(accountAccessGrants.requestedEmail, input.email.trim().toLowerCase()),
                    isLive(input.now)
                )
            )
            .limit(1);
        return row ?? null;
    },

    /** Moves a pending request to its decision. `null` when it was no longer pending. */
    async decide(
        input: {
            readonly id: string;
            readonly status: 'APPROVED' | 'REJECTED';
            readonly decidedById: string;
            readonly now: Date;
            readonly subjectUserId?: string;
            readonly expiresAt?: Date | null;
        },
        tx?: DrizzleClient
    ): Promise<AccountAccessGrantRow | null> {
        const [row] = await clientOf(tx)
            .update(accountAccessGrants)
            .set({
                status: input.status,
                decidedById: input.decidedById,
                decidedAt: input.now,
                ...(input.subjectUserId ? { subjectUserId: input.subjectUserId } : {}),
                ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt })
            })
            .where(
                and(eq(accountAccessGrants.id, input.id), eq(accountAccessGrants.status, 'PENDING'))
            )
            .returning();
        return row ?? null;
    },

    /** Revokes one approved grant. `null` when it was not approved. */
    async revoke(
        input: { readonly id: string; readonly revokedById: string; readonly now: Date },
        tx?: DrizzleClient
    ): Promise<AccountAccessGrantRow | null> {
        const [row] = await clientOf(tx)
            .update(accountAccessGrants)
            .set({ status: 'REVOKED', revokedById: input.revokedById, revokedAt: input.now })
            .where(
                and(
                    eq(accountAccessGrants.id, input.id),
                    eq(accountAccessGrants.status, 'APPROVED')
                )
            )
            .returning();
        return row ?? null;
    },

    /**
     * Retires the approved grant of a pair, expired or not, so a new one can take its place:
     * the live index allows one approved row per pair and does not know about time.
     */
    async retirePair(
        input: {
            readonly granteeUserId: string;
            readonly subjectUserId: string;
            readonly revokedById: string;
            readonly now: Date;
        },
        tx: DrizzleClient
    ): Promise<void> {
        await tx
            .update(accountAccessGrants)
            .set({ status: 'REVOKED', revokedById: input.revokedById, revokedAt: input.now })
            .where(
                and(
                    eq(accountAccessGrants.granteeUserId, input.granteeUserId),
                    eq(accountAccessGrants.subjectUserId, input.subjectUserId),
                    eq(accountAccessGrants.status, 'APPROVED')
                )
            );
    },

    /** One page of grants with the people they name, newest first. */
    async list(
        input: {
            readonly granteeUserId?: string;
            readonly status?: AccountAccessGrantStatus;
            readonly page: number;
            readonly pageSize: number;
        },
        tx?: DrizzleClient
    ): Promise<{ readonly items: readonly AccountAccessGrantListItem[]; readonly total: number }> {
        const db = clientOf(tx);
        const grantee = alias(users, 'grantee');
        const subject = alias(users, 'subject');
        const where = and(
            input.granteeUserId
                ? eq(accountAccessGrants.granteeUserId, input.granteeUserId)
                : undefined,
            input.status ? eq(accountAccessGrants.status, input.status) : undefined
        );
        const [items, [totals]] = await Promise.all([
            db
                .select({
                    id: accountAccessGrants.id,
                    status: accountAccessGrants.status,
                    origin: accountAccessGrants.origin,
                    reason: accountAccessGrants.reason,
                    requestedEmail: accountAccessGrants.requestedEmail,
                    createdAt: accountAccessGrants.createdAt,
                    decidedAt: accountAccessGrants.decidedAt,
                    expiresAt: accountAccessGrants.expiresAt,
                    subjectUserId: accountAccessGrants.subjectUserId,
                    subjectName: subject.displayName,
                    subjectUnclaimed: sql<boolean>`(${subject.provisionedAt} IS NOT NULL AND ${subject.claimedAt} IS NULL AND ${subject.deletedAt} IS NULL)`,
                    invitedAt: accountClaimInvites.createdAt,
                    granteeUserId: accountAccessGrants.granteeUserId,
                    granteeName: grantee.displayName,
                    granteeEmail: grantee.email
                })
                .from(accountAccessGrants)
                .innerJoin(grantee, eq(grantee.id, accountAccessGrants.granteeUserId))
                .leftJoin(subject, eq(subject.id, accountAccessGrants.subjectUserId))
                .leftJoin(
                    accountClaimInvites,
                    and(
                        eq(accountClaimInvites.userId, accountAccessGrants.subjectUserId),
                        isNull(accountClaimInvites.consumedAt),
                        isNull(accountClaimInvites.cancelledAt),
                        gt(accountClaimInvites.expiresAt, sql`now()`)
                    )
                )
                .where(where)
                .orderBy(desc(accountAccessGrants.createdAt), desc(accountAccessGrants.id))
                .limit(input.pageSize)
                .offset((input.page - 1) * input.pageSize),
            db.select({ total: count() }).from(accountAccessGrants).where(where)
        ]);
        return { items, total: totals?.total ?? 0 };
    },

    /** Live grants over one account, for its owner. No operator data on purpose. */
    async listLiveForSubject(
        input: { readonly subjectUserId: string; readonly now: Date },
        tx?: DrizzleClient
    ): Promise<
        readonly { readonly id: string; readonly since: Date; readonly expiresAt: Date | null }[]
    > {
        const rows = await clientOf(tx)
            .select({
                id: accountAccessGrants.id,
                createdAt: accountAccessGrants.createdAt,
                decidedAt: accountAccessGrants.decidedAt,
                expiresAt: accountAccessGrants.expiresAt
            })
            .from(accountAccessGrants)
            .where(
                and(eq(accountAccessGrants.subjectUserId, input.subjectUserId), isLive(input.now))
            )
            .orderBy(desc(accountAccessGrants.createdAt));
        return rows.map((row) => ({
            id: row.id,
            since: row.decidedAt ?? row.createdAt,
            expiresAt: row.expiresAt
        }));
    }
} as const;
