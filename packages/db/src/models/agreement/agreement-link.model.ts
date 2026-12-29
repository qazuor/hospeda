import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { agreementLinks } from '../../schemas/vertical/agreement-link.dbschema.ts';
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
}

/** Shared stateless agreement link repository. */
export const agreementLinkModel = new AgreementLinkModel();
