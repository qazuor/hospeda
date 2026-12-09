/**
 * @file whatsapp-link.model.ts
 *
 * Model for `whatsapp_link` (HOS-2185 T-016, spec 6.4, AC-5). "One active link
 * per user and per phone" is enforced by two partial unique indexes; this model
 * maps their violation to a typed {@link WhatsappLinkConflictError}.
 */

import { and, eq, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type SelectWhatsappLink,
    whatsappLinks
} from '../../schemas/whatsapp/whatsapp-link.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import {
    failWhatsappModel,
    findUniqueViolation,
    logWhatsappOk,
    WhatsappLinkConflictError
} from './whatsapp-model-support.ts';

/** Input of {@link WhatsappLinkModel.findActiveByPhone}. */
export interface FindActiveLinkByPhoneInput {
    readonly phoneE164: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkModel.findActiveByUser}. */
export interface FindActiveLinkByUserInput {
    readonly userId: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkModel.createActive}. */
export interface CreateActiveLinkInput {
    readonly userId: string;
    readonly phoneE164: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkModel.revoke}. */
export interface RevokeLinkInput {
    readonly userId: string;
    readonly now?: Date;
    /**
     * Who revoked it (HOS-2939): the user themself from the panel. Stored with
     * `revoked_kind = 'USER'`; omitted, both columns stay `NULL`.
     */
    readonly revokedBy?: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkModel.revokeById}. */
export interface RevokeLinkByIdInput {
    readonly linkId: string;
    /** The admin who resolved the link review request. */
    readonly revokedBy: string;
    /** The admin's reason, stored on the link. */
    readonly reason: string;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkModel.findById}. */
export interface FindLinkByIdInput {
    readonly linkId: string;
    readonly tx?: DrizzleClient;
}

/** Model for the `whatsapp_link` table. */
export class WhatsappLinkModel extends BaseModelImpl<SelectWhatsappLink> {
    protected table = whatsappLinks;
    public entityName = 'whatsappLink';

    protected getTableName(): string {
        return 'whatsappLinks';
    }

    /**
     * Finds the active (not revoked) link of a phone.
     *
     * @throws DbError if the query fails.
     */
    async findActiveByPhone(input: FindActiveLinkByPhoneInput): Promise<SelectWhatsappLink | null> {
        return this.findActive({
            method: 'findActiveByPhone',
            where: eq(whatsappLinks.phoneE164, input.phoneE164),
            tx: input.tx
        });
    }

    /**
     * Finds the active (not revoked) link of a user.
     *
     * @throws DbError if the query fails.
     */
    async findActiveByUser(input: FindActiveLinkByUserInput): Promise<SelectWhatsappLink | null> {
        return this.findActive({
            method: 'findActiveByUser',
            where: eq(whatsappLinks.userId, input.userId),
            tx: input.tx
        });
    }

    /**
     * Creates an active link.
     *
     * @returns The new link.
     * @throws WhatsappLinkConflictError when the user or the phone already has an
     *   active link (`code: 'LINK_CONFLICT'`, SQLSTATE `23505` in `cause`).
     * @throws DbError for any other failure.
     */
    async createActive(input: CreateActiveLinkInput): Promise<SelectWhatsappLink> {
        const context = { userId: input.userId };
        try {
            const [row] = await this.getClient(input.tx)
                .insert(whatsappLinks)
                .values({ userId: input.userId, phoneE164: input.phoneE164 })
                .returning();
            if (!row) throw new Error('whatsapp_link insert returned no row');
            logWhatsappOk({
                entity: this.entityName,
                method: 'createActive',
                context,
                result: row
            });
            return row;
        } catch (error) {
            const violation = findUniqueViolation(error);
            if (violation) {
                throw new WhatsappLinkConflictError({
                    params: context,
                    conflictsOn: violation.constraint?.includes('phone') ? 'phone' : 'user',
                    cause: error instanceof Error ? error : new Error(String(error))
                });
            }
            failWhatsappModel({ entity: this.entityName, method: 'createActive', context, error });
        }
    }

    /**
     * Revokes the active link of a user. The row is kept (history); only
     * `revoked_at` is set, which frees the user and the phone to link again.
     *
     * @returns The revoked link, or null when the user had no active link.
     * @throws DbError if the update fails.
     */
    async revoke(input: RevokeLinkInput): Promise<SelectWhatsappLink | null> {
        const context = { userId: input.userId };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappLinks)
                .set({
                    revokedAt: input.now ?? new Date(),
                    ...(input.revokedBy ? { revokedBy: input.revokedBy, revokedKind: 'USER' } : {})
                })
                .where(and(eq(whatsappLinks.userId, input.userId), isNull(whatsappLinks.revokedAt)))
                .returning();
            logWhatsappOk({
                entity: this.entityName,
                method: 'revoke',
                context,
                result: { revoked: rows.length }
            });
            return rows[0] ?? null;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'revoke', context, error });
        }
    }

    /**
     * Revokes ONE link by id as an admin (HOS-2939 spec 6.4): `UPDATE ... WHERE
     * id = :id AND revoked_at IS NULL`, writing `revoked_kind = 'ADMIN'`, who and
     * why. A link that is already revoked is left untouched.
     *
     * @returns The revoked link, or null when it was already revoked or unknown.
     * @throws DbError if the update fails.
     */
    async revokeById(input: RevokeLinkByIdInput): Promise<SelectWhatsappLink | null> {
        const context = { linkId: input.linkId, revokedBy: input.revokedBy };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappLinks)
                .set({
                    revokedAt: input.now,
                    revokedBy: input.revokedBy,
                    revokedReason: input.reason,
                    revokedKind: 'ADMIN'
                })
                .where(and(eq(whatsappLinks.id, input.linkId), isNull(whatsappLinks.revokedAt)))
                .returning();
            logWhatsappOk({
                entity: this.entityName,
                method: 'revokeById',
                context,
                result: { revoked: rows.length }
            });
            return rows[0] ?? null;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'revokeById', context, error });
        }
    }

    /**
     * Reads one link by id, active or revoked.
     *
     * @throws DbError if the query fails.
     */
    async findByLinkId(input: FindLinkByIdInput): Promise<SelectWhatsappLink | null> {
        try {
            const [row] = await this.getClient(input.tx)
                .select()
                .from(whatsappLinks)
                .where(eq(whatsappLinks.id, input.linkId))
                .limit(1);
            return row ?? null;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'findByLinkId',
                context: { linkId: input.linkId },
                error
            });
        }
    }

    /** Shared body of the two active lookups. */
    private async findActive(input: {
        readonly method: string;
        readonly where: ReturnType<typeof eq>;
        readonly tx?: DrizzleClient;
    }): Promise<SelectWhatsappLink | null> {
        try {
            const [row] = await this.getClient(input.tx)
                .select()
                .from(whatsappLinks)
                .where(and(input.where, isNull(whatsappLinks.revokedAt)))
                .limit(1);
            return row ?? null;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: input.method,
                context: {},
                error
            });
        }
    }
}

/** Singleton instance of {@link WhatsappLinkModel}. */
export const whatsappLinkModel = new WhatsappLinkModel();
