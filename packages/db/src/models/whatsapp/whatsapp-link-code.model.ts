/**
 * @file whatsapp-link-code.model.ts
 *
 * Model for `whatsapp_link_code` (HOS-2185 T-016, spec 6.4, AC-5). Only the
 * sha256 hash of a code is stored. Consumption is ONE conditional UPDATE, never
 * a read followed by a write, so a code can be used once even under concurrency.
 */

import { and, eq, gt, isNull, lt, or } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type SelectWhatsappLinkCode,
    whatsappLinkCodes
} from '../../schemas/whatsapp/whatsapp-link-code.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';

/** Input of {@link WhatsappLinkCodeModel.create}. */
export interface CreateLinkCodeInput {
    readonly userId: string;
    /** sha256 hex digest of the code. */
    readonly codeHash: string;
    readonly expiresAt: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkCodeModel.consumeByHash}. */
export interface ConsumeLinkCodeInput {
    readonly codeHash: string;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkCodeModel.findPendingByHash}. */
export interface FindPendingLinkCodeInput {
    readonly codeHash: string;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkCodeModel.invalidatePendingForUser}. */
export interface InvalidatePendingLinkCodesInput {
    readonly userId: string;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkCodeModel.deleteStale}. */
export interface DeleteStaleLinkCodesInput {
    readonly cutoff: Date;
    readonly tx?: DrizzleClient;
}

/** Model for the `whatsapp_link_code` table. */
export class WhatsappLinkCodeModel extends BaseModelImpl<SelectWhatsappLinkCode> {
    protected table = whatsappLinkCodes;
    public entityName = 'whatsappLinkCode';

    protected getTableName(): string {
        return 'whatsappLinkCodes';
    }

    /**
     * Stores a new code (hash only).
     *
     * @throws DbError if the insert fails.
     */
    async create(input: CreateLinkCodeInput): Promise<SelectWhatsappLinkCode> {
        const context = { userId: input.userId };
        try {
            const [row] = await this.getClient(input.tx)
                .insert(whatsappLinkCodes)
                .values({
                    userId: input.userId,
                    codeHash: input.codeHash,
                    expiresAt: input.expiresAt
                })
                .returning();
            if (!row) throw new Error('whatsapp_link_code insert returned no row');
            logWhatsappOk({
                entity: this.entityName,
                method: 'create',
                context,
                result: { id: row.id }
            });
            return row;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'create', context, error });
        }
    }

    /**
     * Atomically consumes a code: unused AND not expired sets `used_at` and
     * returns the owning user. `UPDATE ... WHERE used_at IS NULL AND expires_at > now
     * RETURNING`, so concurrent attempts yield exactly one winner.
     *
     * @returns The user id, or null for an unknown, used or expired code.
     * @throws DbError if the update fails.
     */
    async consumeByHash(input: ConsumeLinkCodeInput): Promise<string | null> {
        const context = {};
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappLinkCodes)
                .set({ usedAt: input.now })
                .where(
                    and(
                        eq(whatsappLinkCodes.codeHash, input.codeHash),
                        isNull(whatsappLinkCodes.usedAt),
                        gt(whatsappLinkCodes.expiresAt, input.now)
                    )
                )
                .returning({ userId: whatsappLinkCodes.userId });
            logWhatsappOk({
                entity: this.entityName,
                method: 'consumeByHash',
                context,
                result: { consumed: rows.length }
            });
            return rows[0]?.userId ?? null;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'consumeByHash', context, error });
        }
    }

    /**
     * READ-ONLY lookup of a pending code (HOS-2939 D-6): the owner of an unused,
     * unexpired code, WITHOUT consuming it. The link review request uses it to
     * record which account the requester was trying to link; the code stays
     * usable.
     *
     * @returns The user id, or null for an unknown, used or expired code.
     * @throws DbError if the query fails.
     */
    async findPendingByHash(input: FindPendingLinkCodeInput): Promise<string | null> {
        try {
            const [row] = await this.getClient(input.tx)
                .select({ userId: whatsappLinkCodes.userId })
                .from(whatsappLinkCodes)
                .where(
                    and(
                        eq(whatsappLinkCodes.codeHash, input.codeHash),
                        isNull(whatsappLinkCodes.usedAt),
                        gt(whatsappLinkCodes.expiresAt, input.now)
                    )
                )
                .limit(1);
            return row?.userId ?? null;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'findPendingByHash',
                context: {},
                error
            });
        }
    }

    /**
     * Invalidates every unused, unexpired code of a user (marks it used), so a
     * freshly issued code is the only valid one.
     *
     * @returns The number of invalidated codes.
     * @throws DbError if the update fails.
     */
    async invalidatePendingForUser(input: InvalidatePendingLinkCodesInput): Promise<number> {
        const context = { userId: input.userId };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappLinkCodes)
                .set({ usedAt: input.now })
                .where(
                    and(
                        eq(whatsappLinkCodes.userId, input.userId),
                        isNull(whatsappLinkCodes.usedAt),
                        gt(whatsappLinkCodes.expiresAt, input.now)
                    )
                )
                .returning({ id: whatsappLinkCodes.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'invalidatePendingForUser',
                context,
                result: { invalidated: rows.length }
            });
            return rows.length;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'invalidatePendingForUser',
                context,
                error
            });
        }
    }

    /**
     * Deletes codes that are no longer usable: used before the cutoff, or
     * expired before it (retention).
     *
     * @returns The number of deleted rows.
     * @throws DbError if the delete fails.
     */
    async deleteStale(input: DeleteStaleLinkCodesInput): Promise<number> {
        const context = { cutoff: input.cutoff.toISOString() };
        try {
            const rows = await this.getClient(input.tx)
                .delete(whatsappLinkCodes)
                .where(
                    or(
                        lt(whatsappLinkCodes.usedAt, input.cutoff),
                        lt(whatsappLinkCodes.expiresAt, input.cutoff)
                    )
                )
                .returning({ id: whatsappLinkCodes.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'deleteStale',
                context,
                result: { deleted: rows.length }
            });
            return rows.length;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'deleteStale', context, error });
        }
    }
}

/** Singleton instance of {@link WhatsappLinkCodeModel}. */
export const whatsappLinkCodeModel = new WhatsappLinkCodeModel();
