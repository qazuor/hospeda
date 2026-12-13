/**
 * Attributes one answered WhatsApp interaction to the quota term it consumed
 * (HOS-2783 spec 6.6).
 *
 * Runs AFTER the answer left and after its `ai_usage` row was written. Inside one
 * transaction holding the per-user advisory lock it recounts every term of the
 * gate's snapshot, picks the first term in consumption order with room (or, in
 * the tolerated race, the last term that had room in the snapshot) and inserts
 * the attribution with `ON CONFLICT (inbound_message_id) DO NOTHING`.
 *
 * NEVER throws: a failure is logged as `error` with the inbound id, and the
 * interaction then counts as monthly (the monthly term counts `ai_usage` minus
 * trial attributions). For someone only on a trial that is a gift of 1, visible
 * in the log.
 *
 * Concurrency: the ATTRIBUTION is atomic per person; the DECISION to answer is
 * not (the gate reads without a lock before the agent). Two simultaneous messages
 * with a total balance of 1 are both answered: one interaction of overdraw per
 * concurrent message is tolerated, as the gate already tolerates for notices.
 *
 * @module whatsapp/gate/whatsapp-quota-attribution
 */
import type { WhatsappQuotaConsumptionModel } from '@repo/db';
import { apiLogger } from '../../utils/logger';
import { countTermUsage } from './whatsapp-quota-resolver';
import {
    assembleWhatsAppQuota,
    pickAttributionTerm,
    type WhatsAppQuotaTerm
} from './whatsapp-quota-terms';

/** The model surface the attribution needs. */
export type WhatsAppQuotaAttributionPort = Pick<
    WhatsappQuotaConsumptionModel,
    'countTrialAttributed' | 'countMonthlyAttributed' | 'insertAttribution' | 'withUserQuotaLock'
>;

/** Input of {@link attributeWhatsAppInteraction}. */
export interface AttributeWhatsAppInteractionInput {
    readonly userId: string;
    /** The interaction's `ai_usage` row. */
    readonly aiUsageId: string;
    /** The inbound message answered (idempotency key). */
    readonly inboundMessageId: string;
    /** The terms the gate saw, in consumption order. */
    readonly terms: readonly WhatsAppQuotaTerm[];
    /** The interaction's instant (the moment that counts). */
    readonly now: Date;
    /** The consumption model. */
    readonly consumption: WhatsAppQuotaAttributionPort;
    /** Where failures are reported; defaults to the API logger. */
    readonly logger?: Pick<typeof apiLogger, 'error'>;
}

/** Outcome of {@link attributeWhatsAppInteraction}. */
export type AttributeWhatsAppInteractionResult =
    | { readonly status: 'attributed'; readonly termId: WhatsAppQuotaTerm['id'] }
    | { readonly status: 'duplicate'; readonly termId: WhatsAppQuotaTerm['id'] }
    | { readonly status: 'skipped' }
    | { readonly status: 'failed' };

/**
 * Attributes one interaction. Never throws.
 *
 * @param input - See {@link AttributeWhatsAppInteractionInput}
 * @returns What happened; `failed` was logged.
 */
export async function attributeWhatsAppInteraction(
    input: AttributeWhatsAppInteractionInput
): Promise<AttributeWhatsAppInteractionResult> {
    const { userId, aiUsageId, inboundMessageId, terms, now, consumption } = input;
    if (terms.length === 0) return { status: 'skipped' };
    try {
        return await consumption.withUserQuotaLock({
            userId,
            work: async (tx) => {
                const usedById = new Map<string, number>();
                for (const spec of terms) {
                    usedById.set(
                        spec.id,
                        await countTermUsage({
                            spec,
                            userId,
                            consumption,
                            excludeAiUsageId: aiUsageId,
                            tx
                        })
                    );
                }
                const current = assembleWhatsAppQuota({
                    specs: terms,
                    usedById: (spec) => usedById.get(spec.id) ?? 0
                }).terms;
                const term = pickAttributionTerm({ current, snapshot: terms });
                const inserted = await consumption.insertAttribution({
                    userId,
                    aiUsageId,
                    inboundMessageId,
                    termKind: term.kind,
                    vertical: term.vertical,
                    windowStart: term.window.from,
                    windowEnd: term.window.to,
                    createdAt: now,
                    tx
                });
                return { status: inserted ? 'attributed' : 'duplicate', termId: term.id } as const;
            }
        });
    } catch (error) {
        (input.logger ?? apiLogger).error({
            message: 'WhatsApp interaction not attributed to a quota term; it counts as monthly',
            inboundId: inboundMessageId,
            error: error instanceof Error ? error.message : String(error)
        });
        return { status: 'failed' };
    }
}
