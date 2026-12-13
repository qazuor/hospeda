/**
 * @file whatsapp-inbound-message.model.ts
 *
 * Model for `whatsapp_inbound_message` (HOS-2185 T-015, spec 6.3). Idempotent
 * insert on `wamid` and a lease-based claim that lets the fire-and-forget path
 * and the `whatsapp-inbound-recovery` cron race safely (R-6).
 */

import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type InsertWhatsappInboundMessage,
    type SelectWhatsappInboundMessage,
    whatsappInboundMessages
} from '../../schemas/whatsapp/whatsapp-inbound-message.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';

/** Input of {@link WhatsappInboundMessageModel.findLatestByPhone}. */
export interface FindLatestInboundByPhoneInput {
    /** Canonical E.164 sender. */
    readonly phoneE164: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappInboundMessageModel.insertIfNew}. */
export interface InsertIfNewInboundInput {
    readonly wamid: string;
    readonly fromPhone: string;
    readonly userId?: string | null;
    readonly type: InsertWhatsappInboundMessage['type'];
    readonly body?: string | null;
    readonly buttonPayload?: string | null;
    /** Meta media id of an `audio` message (HOS-2923). */
    readonly mediaId?: string | null;
    /** Meta's own timestamp of the message. */
    readonly receivedAt: Date;
    readonly tx?: DrizzleClient;
}

/** Result of {@link WhatsappInboundMessageModel.insertIfNew}. */
export interface InsertIfNewInboundResult {
    readonly inserted: boolean;
    /** The new row, or null when the wamid already existed. */
    readonly row: SelectWhatsappInboundMessage | null;
}

/** Input of {@link WhatsappInboundMessageModel.claimForProcessing}. */
export interface ClaimInboundInput {
    readonly id: string;
    readonly leaseMs: number;
    /** Reference instant; defaults to the current time. */
    readonly now?: Date;
    readonly tx?: DrizzleClient;
}

/** Input of the terminal transitions. */
export interface InboundTransitionInput {
    readonly id: string;
    readonly now?: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappInboundMessageModel.setTranscript}. */
export interface SetInboundTranscriptInput {
    readonly id: string;
    /** The transcript of the voice note. */
    readonly text: string;
    readonly now?: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappInboundMessageModel.findRecoverable} and `findExhausted`. */
export interface FindInboundForRecoveryInput {
    readonly now: Date;
    /** Attempt cap: rows with `attempts >= maxAttempts` are exhausted. */
    readonly maxAttempts: number;
    readonly limit: number;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappInboundMessageModel.deleteOlderThan}. */
export interface DeleteInboundOlderThanInput {
    readonly cutoff: Date;
    readonly tx?: DrizzleClient;
}

/** Model for the `whatsapp_inbound_message` table. */
export class WhatsappInboundMessageModel extends BaseModelImpl<SelectWhatsappInboundMessage> {
    protected table = whatsappInboundMessages;
    public entityName = 'whatsappInboundMessage';

    protected getTableName(): string {
        return 'whatsappInboundMessages';
    }

    /**
     * Inserts an inbound message unless its `wamid` already exists
     * (`ON CONFLICT (wamid) DO NOTHING`), so Meta's redeliveries are no-ops (AC-3).
     *
     * @param input - The message fields.
     * @returns Whether a row was written, and the row.
     * @throws DbError if the insert fails.
     */
    async insertIfNew(input: InsertIfNewInboundInput): Promise<InsertIfNewInboundResult> {
        const context = { wamid: input.wamid };
        try {
            const rows = await this.getClient(input.tx)
                .insert(whatsappInboundMessages)
                .values({
                    wamid: input.wamid,
                    fromPhone: input.fromPhone,
                    userId: input.userId ?? null,
                    type: input.type,
                    body: input.body ?? null,
                    buttonPayload: input.buttonPayload ?? null,
                    mediaId: input.mediaId ?? null,
                    receivedAt: input.receivedAt
                })
                .onConflictDoNothing({ target: whatsappInboundMessages.wamid })
                .returning();
            const row = rows[0] ?? null;
            logWhatsappOk({
                entity: this.entityName,
                method: 'insertIfNew',
                context,
                result: { inserted: row !== null }
            });
            return { inserted: row !== null, row };
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'insertIfNew', context, error });
        }
    }

    /**
     * Atomically takes a row for processing: a `pending` row, or a `processing`
     * row whose lease expired, becomes `processing` with a fresh lease and
     * `attempts + 1`. One conditional UPDATE, so of any number of concurrent
     * callers exactly one gets the row.
     *
     * @param input - Row id, lease length and optional reference instant.
     * @returns The claimed row, or null when it is not claimable or the claim was lost.
     * @throws DbError if the update fails.
     */
    async claimForProcessing(
        input: ClaimInboundInput
    ): Promise<SelectWhatsappInboundMessage | null> {
        const now = input.now ?? new Date();
        const leaseUntil = new Date(now.getTime() + input.leaseMs);
        const context = { id: input.id, leaseMs: input.leaseMs };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappInboundMessages)
                .set({
                    status: 'processing',
                    attempts: sql`${whatsappInboundMessages.attempts} + 1`,
                    leaseUntil,
                    updatedAt: now
                })
                .where(
                    and(
                        eq(whatsappInboundMessages.id, input.id),
                        or(
                            eq(whatsappInboundMessages.status, 'pending'),
                            and(
                                eq(whatsappInboundMessages.status, 'processing'),
                                lte(whatsappInboundMessages.leaseUntil, now)
                            )
                        )
                    )
                )
                .returning();
            logWhatsappOk({
                entity: this.entityName,
                method: 'claimForProcessing',
                context,
                result: { claimed: rows.length > 0 }
            });
            return rows[0] ?? null;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'claimForProcessing',
                context,
                error
            });
        }
    }

    /**
     * Marks a `processing` row `done` and clears its lease.
     *
     * @returns `true` when the row was processing and is now done.
     * @throws DbError if the update fails.
     */
    async markDone(input: InboundTransitionInput): Promise<boolean> {
        return this.finish({ ...input, method: 'markDone', to: 'done', from: ['processing'] });
    }

    /**
     * Marks a `pending` or `processing` row `failed` (terminal) and clears its lease.
     * The recovery cron uses it once the attempt cap is reached.
     *
     * @returns `true` when the row was open and is now failed.
     * @throws DbError if the update fails.
     */
    async markFailed(input: InboundTransitionInput): Promise<boolean> {
        return this.finish({
            ...input,
            method: 'markFailed',
            to: 'failed',
            from: ['pending', 'processing']
        });
    }

    /**
     * Marks a `pending` or `processing` row `ignored` (nothing to answer, for
     * example a disabled feature flag or an unsupported message type).
     *
     * @returns `true` when the row was open and is now ignored.
     * @throws DbError if the update fails.
     */
    async markIgnored(input: InboundTransitionInput): Promise<boolean> {
        return this.finish({
            ...input,
            method: 'markIgnored',
            to: 'ignored',
            from: ['pending', 'processing']
        });
    }

    /**
     * Stores the transcript of a voice note in the `body` of its `audio` row
     * (HOS-2923), so recovery and the history read it like a text. A row of any
     * other type is never touched.
     *
     * @returns `true` when an audio row was updated.
     * @throws DbError if the update fails.
     */
    async setTranscript(input: SetInboundTranscriptInput): Promise<boolean> {
        const context = { id: input.id };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappInboundMessages)
                .set({ body: input.text, updatedAt: input.now ?? new Date() })
                .where(
                    and(
                        eq(whatsappInboundMessages.id, input.id),
                        eq(whatsappInboundMessages.type, 'audio')
                    )
                )
                .returning({ id: whatsappInboundMessages.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'setTranscript',
                context,
                result: { updated: rows.length }
            });
            return rows.length > 0;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'setTranscript', context, error });
        }
    }

    /**
     * Lists rows the recovery cron may retry: `pending`, or `processing` with an
     * expired lease, in both cases under the attempt cap. Oldest first.
     *
     * @throws DbError if the query fails.
     */
    async findRecoverable(
        input: FindInboundForRecoveryInput
    ): Promise<SelectWhatsappInboundMessage[]> {
        return this.findOpen({ ...input, method: 'findRecoverable', exhausted: false });
    }

    /**
     * Lists open rows (`pending`, or `processing` with an expired lease) that
     * reached the attempt cap; the cron marks them failed and apologises once.
     *
     * @throws DbError if the query fails.
     */
    async findExhausted(
        input: FindInboundForRecoveryInput
    ): Promise<SelectWhatsappInboundMessage[]> {
        return this.findOpen({ ...input, method: 'findExhausted', exhausted: true });
    }

    /**
     * The most recent inbound row of a number (HOS-2939 spec D-5): its
     * `received_at` anchors the 24 h customer-service window of a notice sent
     * later than the message that caused it. Served by the
     * (`from_phone`, `received_at`) index.
     *
     * @returns The row, or null when the number never wrote (or was purged).
     * @throws DbError if the query fails.
     */
    async findLatestByPhone(
        input: FindLatestInboundByPhoneInput
    ): Promise<SelectWhatsappInboundMessage | null> {
        try {
            const [row] = await this.getClient(input.tx)
                .select()
                .from(whatsappInboundMessages)
                .where(eq(whatsappInboundMessages.fromPhone, input.phoneE164))
                .orderBy(desc(whatsappInboundMessages.receivedAt))
                .limit(1);
            return row ?? null;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'findLatestByPhone',
                context: {},
                error
            });
        }
    }

    /**
     * Deletes rows created before the cutoff (30-day retention).
     *
     * @returns The number of deleted rows.
     * @throws DbError if the delete fails.
     */
    async deleteOlderThan(input: DeleteInboundOlderThanInput): Promise<number> {
        const context = { cutoff: input.cutoff.toISOString() };
        try {
            const rows = await this.getClient(input.tx)
                .delete(whatsappInboundMessages)
                .where(lt(whatsappInboundMessages.createdAt, input.cutoff))
                .returning({ id: whatsappInboundMessages.id });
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

    /** Shared body of the terminal transitions. */
    private async finish(input: {
        readonly id: string;
        readonly now?: Date;
        readonly tx?: DrizzleClient;
        readonly method: string;
        readonly to: 'done' | 'failed' | 'ignored';
        readonly from: ReadonlyArray<'pending' | 'processing'>;
    }): Promise<boolean> {
        const context = { id: input.id };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappInboundMessages)
                .set({ status: input.to, leaseUntil: null, updatedAt: input.now ?? new Date() })
                .where(
                    and(
                        eq(whatsappInboundMessages.id, input.id),
                        inArray(whatsappInboundMessages.status, [...input.from])
                    )
                )
                .returning({ id: whatsappInboundMessages.id });
            logWhatsappOk({
                entity: this.entityName,
                method: input.method,
                context,
                result: { updated: rows.length }
            });
            return rows.length > 0;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: input.method, context, error });
        }
    }

    /** Shared body of {@link findRecoverable} and {@link findExhausted}. */
    private async findOpen(
        input: FindInboundForRecoveryInput & {
            readonly method: string;
            readonly exhausted: boolean;
        }
    ): Promise<SelectWhatsappInboundMessage[]> {
        const context = { maxAttempts: input.maxAttempts, limit: input.limit };
        try {
            const rows = await this.getClient(input.tx)
                .select()
                .from(whatsappInboundMessages)
                .where(
                    and(
                        or(
                            eq(whatsappInboundMessages.status, 'pending'),
                            and(
                                eq(whatsappInboundMessages.status, 'processing'),
                                or(
                                    isNull(whatsappInboundMessages.leaseUntil),
                                    lte(whatsappInboundMessages.leaseUntil, input.now)
                                )
                            )
                        ),
                        input.exhausted
                            ? gte(whatsappInboundMessages.attempts, input.maxAttempts)
                            : lt(whatsappInboundMessages.attempts, input.maxAttempts)
                    )
                )
                .orderBy(asc(whatsappInboundMessages.createdAt))
                .limit(input.limit);
            logWhatsappOk({
                entity: this.entityName,
                method: input.method,
                context,
                result: { count: rows.length }
            });
            return rows;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: input.method, context, error });
        }
    }
}

/** Singleton instance of {@link WhatsappInboundMessageModel}. */
export const whatsappInboundMessageModel = new WhatsappInboundMessageModel();
