/**
 * Reads and writes of `account_access_session` (HOS-354 §6.3): each stay of an operator
 * inside a customer's account. The row, and not the cookie, is what keeps the stay alive.
 */
import { and, count, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '../../client.ts';
import {
    type AccountAccessEndReason,
    accountAccessSessions
} from '../../schemas/account-access/account_access_session.dbschema.ts';
import { sessions } from '../../schemas/user/session.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** One stay. */
export type AccountAccessSessionRow = typeof accountAccessSessions.$inferSelect;

const clientOf = (tx?: DrizzleClient): DrizzleClient => tx ?? getDb();

/** Access sessions. */
export const accountAccessSessionModel = {
    /** Opens a stay for a session that Better Auth just created. */
    async open(
        input: {
            readonly sessionId: string;
            readonly operatorSessionId: string;
            readonly actorUserId: string;
            readonly subjectUserId: string;
            readonly grantId: string | null;
            readonly reason: string;
            readonly startedAt: Date;
            readonly expiresAt: Date;
        },
        tx?: DrizzleClient
    ): Promise<AccountAccessSessionRow> {
        const [row] = await clientOf(tx).insert(accountAccessSessions).values(input).returning();
        if (!row) throw new Error('account_access_session insert returned no row');
        return row;
    },

    /**
     * The stay of a session, and whether both sessions it depends on are still there. The
     * customer closing every session, or the operator closing theirs, ends it even if the
     * cookie cache still answers.
     */
    async findBySessionId(
        input: { readonly sessionId: string },
        tx?: DrizzleClient
    ): Promise<{ readonly stay: AccountAccessSessionRow; readonly sessionsAlive: boolean } | null> {
        const operatorSessions = alias(sessions, 'operator_session');
        const [row] = await clientOf(tx)
            .select({
                stay: accountAccessSessions,
                ownId: sessions.id,
                operatorId: operatorSessions.id
            })
            .from(accountAccessSessions)
            .leftJoin(sessions, eq(sessions.id, accountAccessSessions.sessionId))
            .leftJoin(
                operatorSessions,
                and(
                    eq(operatorSessions.id, accountAccessSessions.operatorSessionId),
                    eq(operatorSessions.userId, accountAccessSessions.actorUserId),
                    gt(operatorSessions.expiresAt, sql`now()`)
                )
            )
            .where(eq(accountAccessSessions.sessionId, input.sessionId))
            .limit(1);
        if (!row) return null;
        return { stay: row.stay, sessionsAlive: Boolean(row.ownId && row.operatorId) };
    },

    /** Closes a stay once and deletes its Better Auth session, which ends the access. */
    async close(
        input: {
            readonly sessionId: string;
            readonly endReason: AccountAccessEndReason;
            readonly now: Date;
        },
        tx?: DrizzleClient
    ): Promise<void> {
        const db = clientOf(tx);
        await db
            .update(accountAccessSessions)
            .set({ endedAt: input.now, endReason: input.endReason })
            .where(
                and(
                    eq(accountAccessSessions.sessionId, input.sessionId),
                    isNull(accountAccessSessions.endedAt)
                )
            );
        await db.delete(sessions).where(eq(sessions.id, input.sessionId));
    },

    /** Closes every open stay of an operator in an account, and deletes their sessions. */
    async closeForPair(
        input: {
            readonly actorUserId: string;
            readonly subjectUserId: string;
            readonly now: Date;
        },
        tx: DrizzleClient
    ): Promise<number> {
        const closed = await tx
            .update(accountAccessSessions)
            .set({ endedAt: input.now, endReason: 'REVOKED' })
            .where(
                and(
                    eq(accountAccessSessions.actorUserId, input.actorUserId),
                    eq(accountAccessSessions.subjectUserId, input.subjectUserId),
                    isNull(accountAccessSessions.endedAt)
                )
            )
            .returning({ sessionId: accountAccessSessions.sessionId });
        for (const { sessionId } of closed) {
            await tx.delete(sessions).where(eq(sessions.id, sessionId));
        }
        return closed.length;
    },

    /** The stays in one account for its owner, newest first. No operator data on purpose. */
    async listForSubject(
        input: {
            readonly subjectUserId: string;
            readonly page: number;
            readonly pageSize: number;
        },
        tx?: DrizzleClient
    ): Promise<{
        readonly items: readonly {
            readonly id: string;
            readonly startedAt: Date;
            readonly endedAt: Date;
        }[];
        readonly total: number;
    }> {
        const db = clientOf(tx);
        const where = eq(accountAccessSessions.subjectUserId, input.subjectUserId);
        const [items, [totals]] = await Promise.all([
            db
                .select({
                    id: accountAccessSessions.id,
                    startedAt: accountAccessSessions.startedAt,
                    // A stay nobody closed ended, at the latest, when it expired.
                    endedAt:
                        sql<Date>`coalesce(${accountAccessSessions.endedAt}, ${accountAccessSessions.expiresAt})`.mapWith(
                            accountAccessSessions.expiresAt
                        )
                })
                .from(accountAccessSessions)
                .where(where)
                .orderBy(desc(accountAccessSessions.startedAt))
                .limit(input.pageSize)
                .offset((input.page - 1) * input.pageSize),
            db.select({ total: count() }).from(accountAccessSessions).where(where)
        ]);
        return { items, total: totals?.total ?? 0 };
    }
} as const;
