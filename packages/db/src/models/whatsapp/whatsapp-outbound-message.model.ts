/**
 * @file whatsapp-outbound-message.model.ts
 *
 * Model for `whatsapp_outbound_message` (HOS-2185 T-015, spec 6.3 and 6.8).
 */

import { and, eq, gte, inArray, isNotNull, lt, ne, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type SelectWhatsappOutboundMessage,
    type WhatsappOutboundKind,
    type WhatsappOutboundStatus,
    whatsappOutboundMessages
} from '../../schemas/whatsapp/whatsapp-outbound-message.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';

/**
 * Statuses a callback may move a message FROM, per target status. Meta does not
 * guarantee callback order (`read` can arrive before `delivered`), so a callback
 * never moves a message backwards.
 */
const ALLOWED_PREVIOUS: Readonly<
    Record<WhatsappOutboundStatus, readonly WhatsappOutboundStatus[]>
> = {
    queued: [],
    sent: ['queued'],
    delivered: ['queued', 'sent'],
    read: ['queued', 'sent', 'delivered'],
    failed: ['queued', 'sent']
};

/** Input of {@link WhatsappOutboundMessageModel.create}. */
export interface CreateOutboundInput {
    readonly toPhone: string;
    readonly kind: WhatsappOutboundKind;
    readonly userId?: string | null;
    readonly inboundId?: string | null;
    /** HOS-2783: the quota-term set a quota notice is sent for (see the column). */
    readonly quotaKey?: string | null;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappOutboundMessageModel.setSent}. */
export interface SetOutboundSentInput {
    readonly id: string;
    readonly wamid: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappOutboundMessageModel.updateStatusByWamid}. */
export interface UpdateOutboundStatusInput {
    readonly wamid: string;
    readonly status: WhatsappOutboundStatus;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappOutboundMessageModel.countByKindInRange}. */
export interface CountOutboundByKindInput {
    readonly userId: string;
    readonly kind: WhatsappOutboundKind;
    /** Inclusive lower bound on `created_at`. */
    readonly from: Date;
    /** Exclusive upper bound on `created_at`. */
    readonly to: Date;
    /**
     * HOS-2783: when given, only rows sent for this quota-term set count, so a
     * notice of an earlier set (a trial before a paid plan) never suppresses
     * the notice of the current one.
     */
    readonly quotaKey?: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappOutboundMessageModel.countDeliveredByUser}. */
export interface CountDeliveredByUserInput {
    /** Inclusive lower bound on `created_at`. */
    readonly from: Date;
    /** Exclusive upper bound on `created_at`. */
    readonly to: Date;
    readonly tx?: DrizzleClient;
}

/** One row of {@link WhatsappOutboundMessageModel.countDeliveredByUser}. */
export interface DeliveredByUserRow {
    readonly userId: string;
    /** Messages Meta reports as `delivered` or `read`. */
    readonly delivered: number;
}

/** Input of {@link WhatsappOutboundMessageModel.countDeliveredTotal}. */
export interface CountDeliveredTotalInput {
    /** Inclusive lower bound on `created_at`. */
    readonly from: Date;
    /** Exclusive upper bound on `created_at`. */
    readonly to: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappOutboundMessageModel.deleteOlderThan}. */
export interface DeleteOutboundOlderThanInput {
    readonly cutoff: Date;
    readonly tx?: DrizzleClient;
}

/** Model for the `whatsapp_outbound_message` table. */
export class WhatsappOutboundMessageModel extends BaseModelImpl<SelectWhatsappOutboundMessage> {
    protected table = whatsappOutboundMessages;
    public entityName = 'whatsappOutboundMessage';

    protected getTableName(): string {
        return 'whatsappOutboundMessages';
    }

    /**
     * Records a message about to be sent (`queued`, category `service`).
     *
     * @throws DbError if the insert fails.
     */
    async create(input: CreateOutboundInput): Promise<SelectWhatsappOutboundMessage> {
        const context = { kind: input.kind, userId: input.userId ?? null };
        try {
            const [row] = await this.getClient(input.tx)
                .insert(whatsappOutboundMessages)
                .values({
                    toPhone: input.toPhone,
                    kind: input.kind,
                    userId: input.userId ?? null,
                    inboundId: input.inboundId ?? null,
                    quotaKey: input.quotaKey ?? null
                })
                .returning();
            if (!row) throw new Error('whatsapp_outbound_message insert returned no row');
            logWhatsappOk({ entity: this.entityName, method: 'create', context, result: row });
            return row;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'create', context, error });
        }
    }

    /**
     * Stores Meta's message id and moves a `queued` message to `sent`.
     *
     * @returns `true` when the message was queued and is now sent.
     * @throws DbError if the update fails.
     */
    async setSent(input: SetOutboundSentInput): Promise<boolean> {
        const context = { id: input.id };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappOutboundMessages)
                .set({ wamid: input.wamid, status: 'sent', updatedAt: new Date() })
                .where(
                    and(
                        eq(whatsappOutboundMessages.id, input.id),
                        eq(whatsappOutboundMessages.status, 'queued')
                    )
                )
                .returning({ id: whatsappOutboundMessages.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'setSent',
                context,
                result: { updated: rows.length }
            });
            return rows.length > 0;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'setSent', context, error });
        }
    }

    /**
     * Applies a Meta status callback. The status only moves forward: a late
     * `delivered` after `read` is ignored.
     *
     * @returns The updated row, or null when the wamid is unknown or the callback is stale.
     * @throws DbError if the update fails.
     */
    async updateStatusByWamid(
        input: UpdateOutboundStatusInput
    ): Promise<SelectWhatsappOutboundMessage | null> {
        const context = { status: input.status };
        const previous = ALLOWED_PREVIOUS[input.status];
        if (previous.length === 0) return null;
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappOutboundMessages)
                .set({ status: input.status, updatedAt: new Date() })
                .where(
                    and(
                        eq(whatsappOutboundMessages.wamid, input.wamid),
                        inArray(whatsappOutboundMessages.status, [...previous])
                    )
                )
                .returning();
            logWhatsappOk({
                entity: this.entityName,
                method: 'updateStatusByWamid',
                context,
                result: { updated: rows.length }
            });
            return rows[0] ?? null;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'updateStatusByWamid',
                context,
                error
            });
        }
    }

    /**
     * Counts messages of one kind sent to one user in `[from, to)`, excluding
     * `failed` ones (a notice that never left must be retried, not counted).
     * Backs the once-per-month notices (quota warning, cut-off).
     *
     * @throws DbError if the query fails.
     */
    async countByKindInRange(input: CountOutboundByKindInput): Promise<number> {
        const context = { userId: input.userId, kind: input.kind };
        try {
            const [row] = await this.getClient(input.tx)
                .select({ total: sql<number>`count(*)::int` })
                .from(whatsappOutboundMessages)
                .where(
                    and(
                        eq(whatsappOutboundMessages.userId, input.userId),
                        eq(whatsappOutboundMessages.kind, input.kind),
                        ne(whatsappOutboundMessages.status, 'failed'),
                        gte(whatsappOutboundMessages.createdAt, input.from),
                        lt(whatsappOutboundMessages.createdAt, input.to),
                        input.quotaKey === undefined
                            ? undefined
                            : eq(whatsappOutboundMessages.quotaKey, input.quotaKey)
                    )
                );
            return Number(row?.total ?? 0);
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'countByKindInRange',
                context,
                error
            });
        }
    }

    /**
     * Counts, per user, the messages Meta reports as `delivered` or `read` in
     * `[from, to)`. Meta charges per delivered message, so this is the count
     * behind the staff cost report. Rows with no user (deleted account) are
     * left out: there is no person to attribute them to.
     *
     * @throws DbError if the query fails.
     */
    async countDeliveredByUser(input: CountDeliveredByUserInput): Promise<DeliveredByUserRow[]> {
        const context = { from: input.from.toISOString(), to: input.to.toISOString() };
        try {
            const rows = await this.getClient(input.tx)
                .select({
                    userId: whatsappOutboundMessages.userId,
                    delivered: sql<number>`count(*)::int`
                })
                .from(whatsappOutboundMessages)
                .where(
                    and(
                        isNotNull(whatsappOutboundMessages.userId),
                        inArray(whatsappOutboundMessages.status, ['delivered', 'read']),
                        gte(whatsappOutboundMessages.createdAt, input.from),
                        lt(whatsappOutboundMessages.createdAt, input.to)
                    )
                )
                .groupBy(whatsappOutboundMessages.userId);
            return rows.flatMap((row) =>
                row.userId === null
                    ? []
                    : [{ userId: row.userId, delivered: Number(row.delivered) }]
            );
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'countDeliveredByUser',
                context,
                error
            });
        }
    }

    /**
     * Counts every message Meta reports as `delivered` or `read` in a
     * half-open `created_at` range, whoever it went to.
     *
     * Unlike {@link countDeliveredByUser} it includes messages with no linked
     * user (link-code replies to an unlinked number, rows of deleted users):
     * Meta charges those too, and its free service tier is per number, so the
     * staff cost report needs the whole number's total.
     *
     * @returns The number of delivered or read messages.
     * @throws DbError if the query fails.
     */
    async countDeliveredTotal(input: CountDeliveredTotalInput): Promise<number> {
        const context = { from: input.from.toISOString(), to: input.to.toISOString() };
        try {
            const [row] = await this.getClient(input.tx)
                .select({ delivered: sql<number>`count(*)::int` })
                .from(whatsappOutboundMessages)
                .where(
                    and(
                        inArray(whatsappOutboundMessages.status, ['delivered', 'read']),
                        gte(whatsappOutboundMessages.createdAt, input.from),
                        lt(whatsappOutboundMessages.createdAt, input.to)
                    )
                );
            return Number(row?.delivered ?? 0);
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'countDeliveredTotal',
                context,
                error
            });
        }
    }

    /**
     * Deletes messages created before the cutoff (retention).
     *
     * @returns The number of deleted rows.
     * @throws DbError if the delete fails.
     */
    async deleteOlderThan(input: DeleteOutboundOlderThanInput): Promise<number> {
        const context = { cutoff: input.cutoff.toISOString() };
        try {
            const rows = await this.getClient(input.tx)
                .delete(whatsappOutboundMessages)
                .where(lt(whatsappOutboundMessages.createdAt, input.cutoff))
                .returning({ id: whatsappOutboundMessages.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'deleteOlderThan',
                context,
                result: { deleted: rows.length }
            });
            return rows.length;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'deleteOlderThan',
                context,
                error
            });
        }
    }
}

/** Singleton instance of {@link WhatsappOutboundMessageModel}. */
export const whatsappOutboundMessageModel = new WhatsappOutboundMessageModel();
