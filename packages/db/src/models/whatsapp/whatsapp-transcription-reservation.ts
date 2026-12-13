/**
 * Daily transcription slots of WhatsApp voice notes (HOS-2923).
 *
 * A slot is the `transcription_reserved_at` stamp of an `audio` row of
 * `whatsapp_inbound_message`. It is taken right before the speech-to-text
 * call, under the per-user quota lock, so the per-user daily cap holds under
 * concurrent notes; and it is counted instead of `ai_usage`, so a metering
 * write that fails after a successful call never hands the slot back.
 *
 * @module models/whatsapp/whatsapp-transcription-reservation
 */

import { and, count, eq, gte, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { whatsappInboundMessages } from '../../schemas/whatsapp/whatsapp-inbound-message.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';
import { whatsappQuotaConsumptionModel } from './whatsapp-quota-consumption.model.ts';

/** Entity name in the model logs. */
const ENTITY = 'whatsappInboundMessage';

/**
 * Matches a row that is the user's, or that nobody owns yet. The inbound
 * processor never stamps `user_id` (it is NULL on every real row), so the
 * reservation is what attributes the audio row to the user.
 */
const ownedByOrUnowned = (userId: string) =>
    or(isNull(whatsappInboundMessages.userId), eq(whatsappInboundMessages.userId, userId));

/** Input of {@link countTranscriptionReservations}. */
export interface CountTranscriptionReservationsInput {
    readonly userId: string;
    /** Inclusive start of the window (local midnight). */
    readonly from: Date;
    /** Exclusive end of the window. */
    readonly to: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link reserveTranscription}. */
export interface ReserveTranscriptionInput {
    /** The `audio` row about to be transcribed. */
    readonly id: string;
    /** Its owner; the cap is per user. */
    readonly userId: string;
    /** Slots per window (the feature's `dailyLimitPerUser`). */
    readonly limit: number;
    /** Inclusive start of the window (local midnight). */
    readonly from: Date;
    /** Exclusive end of the window. */
    readonly to: Date;
    /** The reservation moment; must fall in `[from, to)`. */
    readonly now: Date;
}

/**
 * Counts a user's `audio` rows that took a transcription slot in `[from, to)`.
 * Outside the lock it is only a cheap early refusal; {@link reserveTranscription}
 * is the authoritative check.
 *
 * @param input - {@link CountTranscriptionReservationsInput}
 * @returns The number of slots taken in the window.
 * @throws DbError if the query fails.
 */
export async function countTranscriptionReservations(
    input: CountTranscriptionReservationsInput
): Promise<number> {
    const context = { userId: input.userId };
    try {
        const [row] = await (input.tx ?? getDb())
            .select({ total: count(whatsappInboundMessages.id) })
            .from(whatsappInboundMessages)
            .where(
                and(
                    eq(whatsappInboundMessages.userId, input.userId),
                    eq(whatsappInboundMessages.type, 'audio'),
                    gte(whatsappInboundMessages.transcriptionReservedAt, input.from),
                    lt(whatsappInboundMessages.transcriptionReservedAt, input.to)
                )
            );
        const total = Number(row?.total ?? 0);
        logWhatsappOk({
            entity: ENTITY,
            method: 'countTranscriptionReservations',
            context,
            result: { total }
        });
        return total;
    } catch (error) {
        failWhatsappModel({
            entity: ENTITY,
            method: 'countTranscriptionReservations',
            context,
            error
        });
    }
}

/**
 * Takes one of the user's daily transcription slots for an `audio` row,
 * atomically: under `withUserQuotaLock` (the per-user lock attributions take)
 * it counts the user's slots in the window and stamps the row only when one is
 * left, so concurrent notes serialise and exactly `limit` of them get a slot.
 *
 * The slot is kept whatever happens next (provider error, failed metering
 * write), as a failed provider call is still billed. A row that already holds
 * a slot (a retry after a crash) keeps it and is allowed again.
 *
 * @param input - {@link ReserveTranscriptionInput}
 * @returns `true` when the row holds a slot, `false` when the cap is reached.
 * @throws DbError if a query fails.
 */
export async function reserveTranscription(input: ReserveTranscriptionInput): Promise<boolean> {
    const context = { id: input.id, userId: input.userId };
    try {
        const reserved = await whatsappQuotaConsumptionModel.withUserQuotaLock({
            userId: input.userId,
            work: async (tx) => {
                const [own] = await tx
                    .select({ id: whatsappInboundMessages.id })
                    .from(whatsappInboundMessages)
                    .where(
                        and(
                            eq(whatsappInboundMessages.id, input.id),
                            ownedByOrUnowned(input.userId),
                            eq(whatsappInboundMessages.type, 'audio'),
                            isNotNull(whatsappInboundMessages.transcriptionReservedAt)
                        )
                    )
                    .limit(1);
                if (own) return true;
                const used = await countTranscriptionReservations({
                    userId: input.userId,
                    from: input.from,
                    to: input.to,
                    tx
                });
                if (used >= input.limit) return false;
                const rows = await tx
                    .update(whatsappInboundMessages)
                    .set({
                        transcriptionReservedAt: input.now,
                        // Attribute the row: the count above filters by user.
                        userId: input.userId,
                        updatedAt: input.now
                    })
                    .where(
                        and(
                            eq(whatsappInboundMessages.id, input.id),
                            ownedByOrUnowned(input.userId),
                            eq(whatsappInboundMessages.type, 'audio')
                        )
                    )
                    .returning({ id: whatsappInboundMessages.id });
                return rows.length > 0;
            }
        });
        logWhatsappOk({
            entity: ENTITY,
            method: 'reserveTranscription',
            context,
            result: { reserved }
        });
        return reserved;
    } catch (error) {
        failWhatsappModel({ entity: ENTITY, method: 'reserveTranscription', context, error });
    }
}
