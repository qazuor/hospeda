/**
 * WhatsApp webhook ingestion (HOS-2185 T-023, spec 6.3 steps 2-3, AC-1, AC-3).
 *
 * Runs only for a body whose signature already verified. It parses the batch,
 * inserts each inbound message idempotently on `wamid` (Meta redeliveries are
 * no-ops), applies delivery-status callbacks to the outbound rows, and hands
 * the ids of the NEWLY inserted rows to a fire-and-forget `dispatch` seam.
 *
 * Decisions where the spec was silent:
 * - Flag off (`HOSPEDA_WHATSAPP_ASSISTANT_ENABLED=false`): no message or status
 *   is stored, not even for audit. A disabled feature should not accumulate phone
 *   numbers and message text, and the retention job would have nothing to say
 *   about rows that were never going to be answered. The ONE exception is what
 *   Meta charges for (HOS-3020, `whatsapp/spend/record-pricing`): the spend alert
 *   must see it either way, and it holds no phone number or text.
 * - A body that does not parse is logged (no content) and swallowed, so Meta
 *   does not retry it forever. Only a storage failure throws, which answers 500
 *   and lets Meta redeliver (inserts are idempotent). The pricing write of the
 *   spend alert is the exception: it never throws.
 * - `from` is stored as normalized E.164 (T-019). When it cannot be normalized
 *   the digits are kept as `+<digits>` so the row (and a reply) still exist.
 * - Message bodies and phone numbers are never logged: ids and counts only.
 *
 * @module whatsapp/channel/ingest
 */

import {
    type WhatsappInboundMessageModel,
    type WhatsappOutboundMessageModel,
    whatsappInboundMessageModel,
    whatsappMessagePricingModel,
    whatsappOutboundMessageModel
} from '@repo/db';
import {
    type WhatsAppInboundMessage,
    type WhatsAppWebhookPayload,
    WhatsAppWebhookPayloadSchema
} from '@repo/schemas';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { createProcessInboundDispatch } from '../processing/inbound-processor';
import { type PricingRecorder, recordStatusPricing } from '../spend/record-pricing';
import { InvalidWhatsAppPhoneError, normalizeWhatsAppPhone } from './phone';

/** Persistence ports used by ingestion. */
export interface IngestDeps {
    readonly inbound: Pick<WhatsappInboundMessageModel, 'insertIfNew'>;
    readonly outbound: Pick<WhatsappOutboundMessageModel, 'updateStatusByWamid'>;
    readonly pricing: PricingRecorder;
}

/**
 * Seam for processing newly inserted rows (T-024 `processInbound`). Called fire-and-forget after ingestion; errors are logged.
 */
export type InboundDispatch = (input: { readonly inboundIds: readonly string[] }) => Promise<void>;

/**
 * Default dispatch: runs {@link processInbound} for each new row, in order.
 * It never throws; a row it could not finish stays open for the recovery cron
 * (`whatsapp-inbound-recovery`).
 */
export const defaultInboundDispatch: InboundDispatch = createProcessInboundDispatch();

/** Resolves the real models lazily so importing this module needs no DB. */
const defaultDeps = (): IngestDeps => ({
    inbound: whatsappInboundMessageModel,
    outbound: whatsappOutboundMessageModel,
    pricing: whatsappMessagePricingModel
});

/** Result of {@link ingestWhatsAppBody}. */
export interface IngestResult {
    /** Ids of rows inserted by this call (not redeliveries). */
    readonly insertedIds: readonly string[];
    readonly statusesApplied: number;
}

const EMPTY: IngestResult = { insertedIds: [], statusesApplied: 0 };

/**
 * Canonical E.164 for a Meta `from`, falling back to `+<digits>`.
 *
 * Meta's `wa_id` is digits WITH the country code and no `+`. Without the `+`
 * the normalizer reads a bare 10-digit value as an Argentine national number,
 * which turned Danish or Singaporean ids into fake `+549...` numbers.
 */
function toStoredPhone(from: string): string {
    try {
        return normalizeWhatsAppPhone({ raw: `+${from.replace(/\D/g, '')}` }).e164;
    } catch (error) {
        if (!(error instanceof InvalidWhatsAppPhoneError)) throw error;
        apiLogger.warn({ message: 'WhatsApp inbound sender could not be normalized' });
        return `+${from.replace(/\D/g, '')}`;
    }
}

/** Meta's unix-seconds timestamp as a Date (now when unreadable). */
function toReceivedAt(timestamp: string): Date {
    const seconds = Number(timestamp);
    return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date();
}

/** Maps a parsed message to the row fields that depend on its type. */
function toRowFields(message: WhatsAppInboundMessage): {
    readonly type: 'text' | 'interactive' | 'audio' | 'other';
    readonly body: string | null;
    readonly buttonPayload: string | null;
    readonly mediaId: string | null;
} {
    if (message.type === 'text') {
        return { type: 'text', body: message.text.body, buttonPayload: null, mediaId: null };
    }
    if (message.type === 'audio') {
        // HOS-2923: the body stays null until the transcript is written.
        return { type: 'audio', body: null, buttonPayload: null, mediaId: message.audio.id };
    }
    if (message.type === 'interactive') {
        // A list reply (HOS-2971 «menu») is stored like a button reply: its
        // row id is the payload, its title the body.
        const reply = message.interactive.button_reply ?? message.interactive.list_reply;
        return {
            type: 'interactive',
            body: reply?.title ?? null,
            buttonPayload: reply?.id ?? null,
            mediaId: null
        };
    }
    return { type: 'other', body: null, buttonPayload: null, mediaId: null };
}

/** Parses a verified body, or `null` (logged, no content) when it is not usable. */
function parseBody(rawBody: string): WhatsAppWebhookPayload | null {
    let json: unknown;
    try {
        json = JSON.parse(rawBody);
    } catch {
        apiLogger.warn({ message: 'WhatsApp webhook body is not valid JSON' });
        return null;
    }
    const parsed = WhatsAppWebhookPayloadSchema.safeParse(json);
    if (!parsed.success) {
        apiLogger.warn({
            message: 'WhatsApp webhook payload failed validation',
            issues: parsed.error.issues.map((issue) => issue.path.join('.'))
        });
        return null;
    }
    return parsed.data;
}

/**
 * Records only what Meta charges for (flag off).
 *
 * @param input - The raw body and optional injected persistence port.
 */
export async function ingestWhatsAppPricing(input: {
    readonly rawBody: string;
    readonly pricing?: PricingRecorder;
}): Promise<void> {
    const payload = parseBody(input.rawBody);
    if (!payload) return;

    const pricing = input.pricing ?? whatsappMessagePricingModel;
    for (const entry of payload.entry) {
        for (const change of entry.changes) {
            for (const status of change.value.statuses ?? []) {
                await recordStatusPricing({ status, pricing });
            }
        }
    }
}

/**
 * Ingests one verified webhook body.
 *
 * @param input - The raw body and optional injected persistence ports.
 * @returns The ids of newly inserted inbound rows.
 * @throws When storage fails (the route answers 500 so Meta redelivers).
 */
export async function ingestWhatsAppBody(input: {
    readonly rawBody: string;
    readonly deps?: IngestDeps;
}): Promise<IngestResult> {
    const payload = parseBody(input.rawBody);
    if (!payload) return EMPTY;

    const deps = input.deps ?? defaultDeps();
    const insertedIds: string[] = [];
    let statusesApplied = 0;

    for (const entry of payload.entry) {
        for (const change of entry.changes) {
            for (const message of change.value.messages ?? []) {
                const { inserted, row } = await deps.inbound.insertIfNew({
                    wamid: message.id,
                    fromPhone: toStoredPhone(message.from),
                    receivedAt: toReceivedAt(message.timestamp),
                    ...toRowFields(message)
                });
                if (inserted && row) insertedIds.push(row.id);
            }
            for (const status of change.value.statuses ?? []) {
                const updated = await deps.outbound.updateStatusByWamid({
                    wamid: status.id,
                    status: status.status
                });
                if (updated) statusesApplied += 1;
                // HOS-3020: after the outbound update, and it never throws.
                await recordStatusPricing({ status, pricing: deps.pricing });
                if (status.status === 'failed') {
                    apiLogger.warn({
                        message: 'WhatsApp reported a failed delivery',
                        wamid: status.id,
                        errorCodes: (status.errors ?? []).map((e) => e.code ?? null)
                    });
                }
            }
        }
    }
    return { insertedIds, statusesApplied };
}

/**
 * Builds the `onSignedBody` handler for the webhook route: flag check, ingest,
 * then fire-and-forget dispatch of the new rows.
 *
 * @param input - Optional injected persistence ports and dispatch seam.
 * @returns The handler to pass as `onSignedBody`.
 */
export function createWhatsAppSignedBodyHandler(
    input: { readonly deps?: IngestDeps; readonly dispatch?: InboundDispatch } = {}
): (args: { readonly rawBody: string }) => Promise<void> {
    const dispatch = input.dispatch ?? defaultInboundDispatch;
    return async ({ rawBody }) => {
        // Read lazily: `env` is a live binding.
        if (!env?.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED) {
            await ingestWhatsAppPricing({ rawBody, pricing: input.deps?.pricing });
            return;
        }

        const { insertedIds } = await ingestWhatsAppBody({ rawBody, deps: input.deps });
        if (insertedIds.length === 0) return;

        void runDispatch({ dispatch, inboundIds: insertedIds });
    };
}

/** Runs the dispatch seam, logging (never throwing) any failure. */
async function runDispatch(input: {
    readonly dispatch: InboundDispatch;
    readonly inboundIds: readonly string[];
}): Promise<void> {
    try {
        await input.dispatch({ inboundIds: input.inboundIds });
    } catch (error) {
        apiLogger.error({
            message: 'WhatsApp inbound dispatch failed',
            inboundIds: input.inboundIds,
            error: error instanceof Error ? error.message : String(error)
        });
    }
}
