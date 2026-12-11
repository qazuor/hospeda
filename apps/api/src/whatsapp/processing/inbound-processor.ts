/**
 * Inbound processor (HOS-2185 T-024, spec 6.3 step 4, 6.5, R-6).
 *
 * Takes one `whatsapp_inbound_message` row: claims it under a lease, marks it
 * read, then dispatches it. Non-text, non-button messages get the `non_text`
 * copy. Everything else goes to the injected ports in order: `linking`
 * (T-029) and, when linking did not handle it, `conversation` (T-047: gate,
 * button resolution or the agent). Both are composed in `defaultDeps`, built
 * once per process and shared by the webhook (T-025) and the recovery cron
 * (T-026).
 *
 * Flag off (spec 6.5 step 1, AC-1): the row is marked `ignored` before it is
 * claimed, nothing is marked read, nothing is sent. The webhook and the cron
 * already stop earlier; this covers a row stored while the flag was on.
 *
 * Failure model: the processor NEVER throws. A lost claim does nothing. A
 * thrown port error is logged and the row is left `processing`: the lease
 * (5 min) expires on its own and the recovery cron retries it, up to the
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
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { createDefaultConversationPort } from '../agent/conversation-deps';
import type { InboundDispatch } from '../channel/ingest';
import type { OutboundKind, OutboundSenderErrorCode } from '../channel/outbound-sender';
import { createDefaultWhatsAppClient, sendWhatsAppMessage } from '../channel/outbound-sender';
import { WHATSAPP_COPY } from '../copy';
import { createLinkingPort } from '../linking/linking-port';
import { buildLinkWelcomeForUser } from '../menu/link-welcome';
import { FINAL_SEND_FAILURES } from './send-failures';

/**
 * Lease taken on a row while it is being processed.
 *
 * There is no lease renewal, so a turn must finish inside it or the recovery
 * cron would start a parallel one on a live row. The agent run is bounded by
 * `WHATSAPP_AGENT_TURN_TIMEOUT_MS` (90 s); the lease is at least 3x that, which
 * leaves the margin for the gate, the sends and the history. A crashed worker
 * is retried once this expires.
 */
export const INBOUND_LEASE_MS = 5 * 60_000;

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

/** Conversation port (T-047): runs the agent or resolves a button. */
export interface ConversationPort {
    readonly handle: (input: { readonly inbound: InboundRow }) => Promise<void>;
}

/** Everything the processor depends on. */
export interface InboundProcessorDeps {
    readonly inbound: Pick<
        WhatsappInboundMessageModel,
        'claimForProcessing' | 'markDone' | 'markIgnored'
    >;
    /** Whether the assistant is enabled (`HOSPEDA_WHATSAPP_ASSISTANT_ENABLED`), read per message. */
    readonly isEnabled: () => boolean;
    /** Marks the inbound message as read on WhatsApp. Best effort. */
    readonly markAsRead: (input: { readonly wamid: string }) => Promise<void>;
    /** Sends a fixed-copy text reply to the sender. */
    readonly sendReply: (input: {
        readonly userId: string | null;
        readonly toE164: string;
        readonly inboundId: string;
        readonly kind: OutboundKind;
        readonly text: string;
        /** HOS-2783: the quota-set identity of a quota notice (`quota_key`). */
        readonly quotaKey?: string;
    }) => Promise<SendReplyResult>;
    readonly linking: LinkingPort;
    readonly conversation: ConversationPort;
}

/** What happened to one inbound row. */
export interface ProcessInboundResult {
    readonly outcome: 'done' | 'ignored' | 'lost_claim' | 'error';
}

/** Real dependencies, built on first use so importing this module needs no DB. */
const buildDefaultDeps = (): InboundProcessorDeps => {
    const sendReply: InboundProcessorDeps['sendReply'] = async (input) => {
        const result = await sendWhatsAppMessage({
            userId: input.userId,
            toE164: input.toE164,
            kind: input.kind,
            inboundId: input.inboundId,
            content: { type: 'text', body: input.text },
            ...(input.quotaKey ? { quotaKey: input.quotaKey } : {})
        });
        return result.ok ? { ok: true } : { ok: false, code: result.error.code };
    };
    return {
        inbound: whatsappInboundMessageModel,
        // Read lazily: `env` is a live binding.
        isEnabled: () => Boolean(env?.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED),
        markAsRead: async ({ wamid }) => {
            const client = createDefaultWhatsAppClient();
            if (!client) return;
            const result = await client.markAsRead({ wamid });
            if (!result.ok) throw new Error(`markAsRead failed: ${result.error.code}`);
        },
        sendReply,
        linking: createLinkingPort({ sendReply, buildWelcome: buildLinkWelcomeForUser }),
        conversation: createDefaultConversationPort({ sendReply })
    };
};

let cachedDefaultDeps: InboundProcessorDeps | undefined;

/** The real dependencies, built once per process. */
const defaultDeps = (): InboundProcessorDeps => {
    cachedDefaultDeps ??= buildDefaultDeps();
    return cachedDefaultDeps;
};

/**
 * Text, button replies and voice notes (HOS-2923) are processable; everything
 * else is `non_text`. A voice note goes through linking like a text, so an
 * unlinked number gets the link notice and nothing is downloaded.
 */
const isReadable = (row: InboundRow): boolean =>
    row.type === 'text' || row.type === 'interactive' || row.type === 'audio';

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
 * @param input - The row id and optional injected dependencies.
 * @returns `done`, `ignored` (flag off), `lost_claim` (another worker owns it) or `error` (left for retry).
 */
export async function processInbound(input: {
    readonly inboundId: string;
    readonly deps?: InboundProcessorDeps;
}): Promise<ProcessInboundResult> {
    const { inboundId } = input;
    try {
        const deps = input.deps ?? defaultDeps();
        if (!deps.isEnabled()) {
            await deps.inbound.markIgnored({ id: inboundId });
            return { outcome: 'ignored' };
        }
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
