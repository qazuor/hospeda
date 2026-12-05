/**
 * Inbound processor (HOS-2185 T-024, spec 6.3 step 4, 6.5, R-6).
 *
 * Takes one `whatsapp_inbound_message` row: claims it under a lease, marks it
 * read, then dispatches it. Non-text, non-button messages get the `non_text`
 * copy. Everything else goes to the injected ports in order: `linking`
 * (T-029, composed in `defaultDeps`) and, when linking did not handle it,
 * `conversation` (T-047/T-048, still a no-op until composed).
 *
 * Failure model: the processor NEVER throws. A lost claim does nothing. A
 * thrown port error is logged and the row is left `processing`: the lease
 * (2 min) expires on its own and the recovery cron retries it, up to the
 * attempt cap (there is no explicit "release lease" operation on the model).
 *
 * Logs carry ids only, never message bodies or phone numbers.
 *
 * @module whatsapp/processing/inbound-processor
 */

import {
    type SelectWhatsappInboundMessage,
    type WhatsappInboundMessageModel,
    whatsappInboundMessageModel
} from '@repo/db';
import { apiLogger } from '../../utils/logger';
import type { InboundDispatch } from '../channel/ingest';
import type { OutboundKind, OutboundSenderErrorCode } from '../channel/outbound-sender';
import { createDefaultWhatsAppClient, sendWhatsAppMessage } from '../channel/outbound-sender';
import { WHATSAPP_COPY } from '../copy';
import { createLinkingPort } from '../linking/linking-port';

/** Lease taken on a row while it is being processed. */
export const INBOUND_LEASE_MS = 2 * 60_000;

/** A claimed inbound row. */
export type InboundRow = SelectWhatsappInboundMessage;

/** Result of a reply attempt. */
export type SendReplyResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly code: OutboundSenderErrorCode };

/** Linking port (T-029): handles link codes and unlinked senders. */
export interface LinkingPort {
    /** `handled: true` means the message was answered here and must go no further. */
    readonly tryHandle: (input: {
        readonly inbound: InboundRow;
    }) => Promise<{ readonly handled: boolean }>;
}

/** Conversation port (T-047/T-048): runs the agent or resolves a button. */
export interface ConversationPort {
    readonly handle: (input: { readonly inbound: InboundRow }) => Promise<void>;
}

/** Everything the processor depends on. */
export interface InboundProcessorDeps {
    readonly inbound: Pick<WhatsappInboundMessageModel, 'claimForProcessing' | 'markDone'>;
    /** Marks the inbound message as read on WhatsApp. Best effort. */
    readonly markAsRead: (input: { readonly wamid: string }) => Promise<void>;
    /** Sends a fixed-copy text reply to the sender. */
    readonly sendReply: (input: {
        readonly userId: string | null;
        readonly toE164: string;
        readonly inboundId: string;
        readonly kind: OutboundKind;
        readonly text: string;
    }) => Promise<SendReplyResult>;
    readonly linking: LinkingPort;
    readonly conversation: ConversationPort;
}

/** What happened to one inbound row. */
export interface ProcessInboundResult {
    readonly outcome: 'done' | 'lost_claim' | 'error';
}

const noopConversation: ConversationPort = { handle: async () => undefined };

/** Real dependencies, resolved lazily so importing this module needs no DB. */
const defaultDeps = (): InboundProcessorDeps => {
    const sendReply: InboundProcessorDeps['sendReply'] = async (input) => {
        const result = await sendWhatsAppMessage({
            userId: input.userId,
            toE164: input.toE164,
            kind: input.kind,
            inboundId: input.inboundId,
            content: { type: 'text', body: input.text }
        });
        return result.ok ? { ok: true } : { ok: false, code: result.error.code };
    };
    return {
        inbound: whatsappInboundMessageModel,
        markAsRead: async ({ wamid }) => {
            const client = createDefaultWhatsAppClient();
            if (!client) return;
            const result = await client.markAsRead({ wamid });
            if (!result.ok) throw new Error(`markAsRead failed: ${result.error.code}`);
        },
        sendReply,
        linking: createLinkingPort({ sendReply }),
        conversation: noopConversation
    };
};

/** Reply failures that a retry cannot fix: the row is finished anyway. */
const FINAL_SEND_FAILURES: ReadonlySet<OutboundSenderErrorCode> = new Set([
    'window_closed',
    'invalid_recipient'
]);

/** Text and button replies are processable; everything else is `non_text`. */
const isReadable = (row: InboundRow): boolean => row.type === 'text' || row.type === 'interactive';

/** Runs the dispatch of one claimed row. Throws on a retryable failure. */
async function dispatchRow(input: {
    readonly row: InboundRow;
    readonly deps: InboundProcessorDeps;
}): Promise<void> {
    const { row, deps } = input;
    if (!isReadable(row)) {
        const sent = await deps.sendReply({
            userId: row.userId ?? null,
            toE164: row.fromPhone,
            inboundId: row.id,
            kind: 'non_text',
            text: WHATSAPP_COPY.nonText
        });
        if (!sent.ok && !FINAL_SEND_FAILURES.has(sent.code)) {
            throw new Error(`non_text reply failed: ${sent.code}`);
        }
        return;
    }
    const linking = await deps.linking.tryHandle({ inbound: row });
    if (linking.handled) return;
    await deps.conversation.handle({ inbound: row });
}

/**
 * Processes one inbound row. Never throws.
 *
 * @param input - The row id and optional injected dependencies. The default
 *   conversation port is a no-op until T-047 is composed in.
 * @returns `done`, `lost_claim` (another worker owns it) or `error` (left for retry).
 */
export async function processInbound(input: {
    readonly inboundId: string;
    readonly deps?: InboundProcessorDeps;
}): Promise<ProcessInboundResult> {
    const { inboundId } = input;
    try {
        const deps = input.deps ?? defaultDeps();
        const row = await deps.inbound.claimForProcessing({
            id: inboundId,
            leaseMs: INBOUND_LEASE_MS
        });
        if (!row) return { outcome: 'lost_claim' };

        try {
            await deps.markAsRead({ wamid: row.wamid });
        } catch (error) {
            apiLogger.warn({
                message: 'WhatsApp markAsRead failed',
                inboundId,
                error: error instanceof Error ? error.message : String(error)
            });
        }

        await dispatchRow({ row, deps });
        await deps.inbound.markDone({ id: inboundId });
        return { outcome: 'done' };
    } catch (error) {
        apiLogger.error({
            message: 'WhatsApp inbound processing failed; left for recovery',
            inboundId,
            error: error instanceof Error ? error.message : String(error)
        });
        return { outcome: 'error' };
    }
}

/**
 * Builds the ingestion dispatch seam: processes each new row, one after the
 * other (messages of one sender keep their order), never throwing.
 *
 * @param input - Optional `process` override (tests).
 * @returns An {@link InboundDispatch}.
 */
export function createProcessInboundDispatch(
    input: {
        readonly process?: (args: { readonly inboundId: string }) => Promise<ProcessInboundResult>;
    } = {}
): InboundDispatch {
    const run = input.process ?? processInbound;
    return async ({ inboundIds }) => {
        for (const inboundId of inboundIds) {
            try {
                await run({ inboundId });
            } catch (error) {
                apiLogger.error({
                    message: 'WhatsApp inbound dispatch item failed',
                    inboundId,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
        }
    };
}
