import { and, eq, exists, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { agreements, agreementVersions } from '../../schemas/vertical/agreement.dbschema.ts';
import { agreementLinks } from '../../schemas/vertical/agreement-link.dbschema.ts';
import {
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * Reads and writes of the hashed agreement payment links (HOS-2211, "Agreement link").
 * The plaintext token never reaches this layer: only its SHA-256 is stored.
 */
export class AgreementLinkModel {
    /** Inserts one link row. A 23505 on the open-version unique index propagates to the caller. */
    async insert(
        input: {
            readonly tokenHash: string;
            readonly customerUserId: string;
            readonly agreementVersionId: string;
            readonly expiresAt: Date;
            readonly locale: string;
            readonly createdBy: string;
            readonly now: Date;
        },
        tx: DrizzleClient
    ): Promise<void> {
        await tx.insert(agreementLinks).values({
            tokenHash: input.tokenHash,
            customerUserId: input.customerUserId,
            agreementVersionId: input.agreementVersionId,
            expiresAt: input.expiresAt,
            locale: input.locale,
            createdBy: input.createdBy,
            createdAt: input.now
        });
    }

    /**
     * Revokes every non-revoked link of a version: open links (`consumed_at IS NULL`) with
     * `openReason`, consumed links with `consumedReason`. A link already revoked is left alone.
     *
     * @returns How many links were revoked.
     */
    async revokeByVersion(
        input: {
            readonly versionId: string;
            readonly openReason: string;
            readonly consumedReason: string;
            readonly now: Date;
        },
        tx: DrizzleClient
    ): Promise<number> {
        const open = await tx
            .update(agreementLinks)
            .set({ revokedAt: input.now, revokeReason: input.openReason })
            .where(
                and(
                    eq(agreementLinks.agreementVersionId, input.versionId),
                    isNull(agreementLinks.revokedAt),
                    isNull(agreementLinks.consumedAt)
                )
            )
            .returning({ id: agreementLinks.id });
        const consumed = await tx
            .update(agreementLinks)
            .set({ revokedAt: input.now, revokeReason: input.consumedReason })
            .where(
                and(
                    eq(agreementLinks.agreementVersionId, input.versionId),
                    isNull(agreementLinks.revokedAt),
                    isNotNull(agreementLinks.consumedAt)
                )
            )
            .returning({ id: agreementLinks.id });
        return open.length + consumed.length;
    }

    /**
     * Revokes every non-revoked link of every version of an agreement: AG4, inside the ending
     * transaction. A link revoked before keeps its own reason.
     *
     * @returns How many links were revoked.
     */
    async revokeByAgreement(
        input: { readonly agreementId: string; readonly reason: string; readonly now: Date },
        tx: DrizzleClient
    ): Promise<number> {
        const rows = await tx
            .update(agreementLinks)
            .set({ revokedAt: input.now, revokeReason: input.reason })
            .where(
                and(
                    isNull(agreementLinks.revokedAt),
                    inArray(
                        agreementLinks.agreementVersionId,
                        tx
                            .select({ id: agreementVersions.id })
                            .from(agreementVersions)
                            .where(eq(agreementVersions.agreementId, input.agreementId))
                    )
                )
            )
            .returning({ id: agreementLinks.id });
        return rows.length;
    }

    /**
     * Reads one link by the hash of its token, with its version, its agreement and the live
     * payer of THAT version (at most one, `uq_subscription_live_payer_per_version`). It takes no
     * lock: links are the last level of the lock order.
     *
     * @returns The joined row, or `null` when no link has that hash.
     */
    async findByTokenHash(input: { readonly tokenHash: string; readonly tx?: DrizzleClient }) {
        const [row] = await (input.tx ?? getDb())
            .select({
                link: agreementLinks,
                version: agreementVersions,
                agreement: agreements,
                livePayer: subscriptions
            })
            .from(agreementLinks)
            .innerJoin(
                agreementVersions,
                eq(agreementVersions.id, agreementLinks.agreementVersionId)
            )
            .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
            .leftJoin(
                subscriptions,
                and(
                    eq(subscriptions.agreementVersionId, agreementVersions.id),
                    eq(subscriptions.class, 'ACUERDO'),
                    inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
                )
            )
            .where(eq(agreementLinks.tokenHash, input.tokenHash));
        return row ?? null;
    }

    /**
     * Records the payer a CARD link reached. `consumed_at` keeps the FIRST consumption; the payer
     * is always the last one. The write only lands on a link nobody revoked, for the pending CARD
     * payer of the link's own version.
     *
     * @returns Whether the row was written; `false` must abort the caller's transaction.
     */
    async recordPayer(
        input: {
            readonly linkId: string;
            readonly payerSubscriptionId: string;
            readonly now: Date;
        },
        tx: DrizzleClient
    ): Promise<boolean> {
        const rows = await tx
            .update(agreementLinks)
            .set({
                consumedSubscriptionId: input.payerSubscriptionId,
                consumedAt: sql`COALESCE(${agreementLinks.consumedAt}, ${input.now.toISOString()}::timestamptz)`
            })
            .where(
                and(
                    eq(agreementLinks.id, input.linkId),
                    isNull(agreementLinks.revokedAt),
                    exists(
                        tx
                            .select({ one: sql`1` })
                            .from(subscriptions)
                            .where(
                                and(
                                    eq(subscriptions.id, input.payerSubscriptionId),
                                    eq(
                                        subscriptions.agreementVersionId,
                                        agreementLinks.agreementVersionId
                                    ),
                                    eq(subscriptions.class, 'ACUERDO'),
                                    eq(subscriptions.paymentMethod, 'CARD'),
                                    eq(subscriptions.status, 'PENDING_AUTHORIZATION')
                                )
                            )
                    )
                )
            )
            .returning({ id: agreementLinks.id });
        return rows.length > 0;
    }
}

/** Shared stateless agreement link repository. */
export const agreementLinkModel = new AgreementLinkModel();
