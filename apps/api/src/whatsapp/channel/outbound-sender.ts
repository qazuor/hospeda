/**
 * WhatsApp outbound sender (HOS-2185 T-021, spec 6.7 and 6.8, AC-12).
 *
 * Every message is recorded in `whatsapp_outbound_message` BEFORE the Cloud API
 * call (`queued`), then moved to `sent` with Meta's wamid or to `failed`, so a
 * crash mid-send leaves an auditable `queued` row. Long text is split on
 * paragraph, line or sentence boundaries to fit WhatsApp's 4096-character
 * limit; consecutive parts to the same recipient are spaced at least 6 s apart
 * (the business/consumer pair limit). Nothing is sent when the inbound
 * message being answered is older than the 24 h customer-service window.
 *
 * Models, client, clock and sleep are injected; the defaults resolve the real
 * ones lazily so importing this module needs neither a database nor secrets.
 * Bodies and phone numbers are never logged.
 *
 * @module whatsapp/channel/outbound-sender
 */

import {
    type WhatsappInboundMessageModel,
    type WhatsappOutboundMessageModel,
    whatsappInboundMessageModel,
    whatsappOutboundMessageModel
} from '@repo/db';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { toGraphRecipient } from './phone';
import {
    createWhatsAppClient,
    type WhatsAppClient,
    type WhatsAppClientError,
    type WhatsAppClientErrorCode
} from './whatsapp-client';
import type { WhatsAppListMessage } from './whatsapp-list';

/** WhatsApp text message limit. */
export const WHATSAPP_TEXT_LIMIT = 4096;

/** Minimum spacing between consecutive parts to the same recipient. */
export const WHATSAPP_PAIR_SPACING_MS = 6_000;

/** Customer-service window: replies are allowed this long after the inbound. */
export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Outbound `kind` column value. */
export type OutboundKind = Parameters<WhatsappOutboundMessageModel['create']>[0]['kind'];

/** Failure kinds: the client's, plus a missing configuration. */
export type OutboundSenderErrorCode = WhatsAppClientErrorCode | 'not_configured';

/** A typed sender error. */
export interface OutboundSenderError {
    readonly code: OutboundSenderErrorCode;
    readonly message: string;
}

/** What to send: text (split when long), reply buttons or a list (one message each). */
export type OutboundContent =
    | { readonly type: 'text'; readonly body: string }
    | {
          readonly type: 'buttons';
          readonly body: string;
          readonly buttons: readonly { readonly id: string; readonly title: string }[];
      }
    | ({ readonly type: 'list' } & WhatsAppListMessage);

/** Persistence ports used by the sender. */
export interface OutboundSenderDeps {
    readonly outbound: Pick<WhatsappOutboundMessageModel, 'create' | 'setSent' | 'update'>;
    readonly inbound: Pick<WhatsappInboundMessageModel, 'findById'>;
    /** Returns the client, or `null` when WhatsApp credentials are not configured. */
    readonly client: () => WhatsAppClient | null;
    readonly sleep: (ms: number) => Promise<void>;
    readonly now: () => Date;
}

/** One part that left successfully. */
export interface SentPart {
    readonly outboundId: string;
    readonly wamid: string;
}

/** Result of {@link sendWhatsAppMessage}. */
export type SendWhatsAppMessageResult =
    | { readonly ok: true; readonly parts: readonly SentPart[] }
    | {
          readonly ok: false;
          readonly error: OutboundSenderError;
          /** Parts that were already sent before the failure. */
          readonly sentParts: number;
      };

/** Input of {@link sendWhatsAppMessage}. */
export interface SendWhatsAppMessageInput {
    /** Recipient's user id, `null` for an unlinked number. */
    readonly userId: string | null;
    /** Canonical E.164 recipient (`+549…`). */
    readonly toE164: string;
    readonly kind: OutboundKind;
    /**
     * The inbound row being answered. Its `received_at` anchors the 24 h
     * window. `null` means the caller vouches for the window (no check).
     */
    readonly inboundId: string | null;
    readonly content: OutboundContent;
    /** HOS-2783: the quota-set identity stored on a quota notice's rows. */
    readonly quotaKey?: string;
    readonly deps?: OutboundSenderDeps;
}

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

/** Builds the real client from env, or `null` when any credential is missing. */
export const createDefaultWhatsAppClient = (): WhatsAppClient | null => {
    const accessToken = env?.HOSPEDA_WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = env?.HOSPEDA_WHATSAPP_PHONE_NUMBER_ID;
    const graphVersion = env?.HOSPEDA_WHATSAPP_GRAPH_API_VERSION;
    if (!accessToken || !phoneNumberId || !graphVersion) return null;
    return createWhatsAppClient({ accessToken, phoneNumberId, graphVersion });
};

/** Resolves the real models lazily so importing this module needs no DB. */
const defaultDeps = (): OutboundSenderDeps => ({
    outbound: whatsappOutboundMessageModel,
    inbound: whatsappInboundMessageModel,
    client: createDefaultWhatsAppClient,
    sleep: defaultSleep,
    now: () => new Date()
});

/** Boundaries tried in order when a part has to be cut: paragraph, line, sentence, word. */
const BOUNDARIES: readonly RegExp[] = [/\n\n/g, /\n/g, /[.!?…]["')\]]?\s/g, /\s/g];

/** Index just after the last boundary match in `window` (at least 1), or -1. */
function lastBoundaryEnd(input: { readonly window: string; readonly pattern: RegExp }): number {
    let end = -1;
    for (const match of input.window.matchAll(input.pattern)) {
        const candidate = match.index + match[0].length;
        if (candidate > 0 && candidate < input.window.length) end = candidate;
    }
    return end;
}

/**
 * Splits text into parts no longer than `maxLength`, cutting on the coarsest
 * boundary available (paragraph, then line, sentence, word, finally a hard cut).
 * Parts are trimmed and never empty.
 *
 * @param input - The text and the per-part limit.
 * @returns The parts in order.
 */
export function splitWhatsAppText(input: {
    readonly text: string;
    readonly maxLength: number;
}): string[] {
    const parts: string[] = [];
    let rest = input.text.trim();
    while (rest.length > input.maxLength) {
        const window = rest.slice(0, input.maxLength + 1);
        let cut = -1;
        for (const pattern of BOUNDARIES) {
            const end = lastBoundaryEnd({ window, pattern });
            if (end > 0) {
                cut = end;
                break;
            }
        }
        if (cut <= 0 || cut > input.maxLength) cut = input.maxLength;
        const part = rest.slice(0, cut).trim();
        if (part.length > 0) parts.push(part);
        rest = rest.slice(cut).trim();
    }
    if (rest.length > 0) parts.push(rest);
    return parts;
}

const failure = (input: {
    readonly error: OutboundSenderError;
    readonly sentParts: number;
}): SendWhatsAppMessageResult => ({ ok: false, ...input });

/**
 * Records and sends a WhatsApp message (one row per part).
 *
 * Never throws for delivery problems: they come back as a typed result. A
 * persistence failure on the queue row does throw (nothing was sent); one
 * while marking the outcome is logged and does not hide the send result.
 *
 * @param input - Recipient, kind, answered inbound and content.
 * @returns The sent parts, or the typed error and how many parts left first.
 */
export async function sendWhatsAppMessage(
    input: SendWhatsAppMessageInput
): Promise<SendWhatsAppMessageResult> {
    const deps = input.deps ?? defaultDeps();

    if (input.inboundId !== null) {
        const inbound = await deps.inbound.findById(input.inboundId);
        const open =
            inbound !== null &&
            deps.now().getTime() - inbound.receivedAt.getTime() <= WHATSAPP_WINDOW_MS;
        if (!open) {
            apiLogger.warn({
                message: 'WhatsApp send refused: customer-service window closed',
                inboundId: input.inboundId,
                kind: input.kind
            });
            return failure({
                error: { code: 'window_closed', message: 'The 24 h window is closed' },
                sentParts: 0
            });
        }
    }

    const client = deps.client();
    if (!client) {
        return failure({
            error: { code: 'not_configured', message: 'WhatsApp credentials are not configured' },
            sentParts: 0
        });
    }

    const to = toGraphRecipient({ e164: input.toE164 });
    const texts =
        input.content.type === 'text'
            ? splitWhatsAppText({ text: input.content.body, maxLength: WHATSAPP_TEXT_LIMIT })
            : [input.content.body];
    const content = input.content;
    const sent: SentPart[] = [];

    for (const [index, body] of texts.entries()) {
        if (index > 0) await deps.sleep(WHATSAPP_PAIR_SPACING_MS);

        const row = await deps.outbound.create({
            toPhone: input.toE164,
            kind: input.kind,
            userId: input.userId,
            inboundId: input.inboundId,
            ...(input.quotaKey ? { quotaKey: input.quotaKey } : {})
        });

        const result =
            content.type === 'buttons'
                ? await client.sendReplyButtons({ to, body, buttons: content.buttons })
                : content.type === 'list'
                  ? await client.sendList({ ...content, to })
                  : await client.sendText({ to, body });

        if (!result.ok) {
            await markFailed({ deps, outboundId: row.id });
            return failure({ error: toSenderError(result.error), sentParts: sent.length });
        }

        try {
            await deps.outbound.setSent({ id: row.id, wamid: result.wamid });
        } catch (error) {
            apiLogger.error({
                message: 'WhatsApp outbound row could not be marked sent',
                outboundId: row.id,
                error: error instanceof Error ? error.message : String(error)
            });
        }
        sent.push({ outboundId: row.id, wamid: result.wamid });
    }

    return { ok: true, parts: sent };
}

/** Marks a row `failed`; a storage error here must not mask the send error. */
async function markFailed(input: {
    readonly deps: OutboundSenderDeps;
    readonly outboundId: string;
}): Promise<void> {
    try {
        await input.deps.outbound.update(
            { id: input.outboundId },
            { status: 'failed', updatedAt: input.deps.now() }
        );
    } catch (error) {
        apiLogger.error({
            message: 'WhatsApp outbound row could not be marked failed',
            outboundId: input.outboundId,
            error: error instanceof Error ? error.message : String(error)
        });
    }
}

/** Drops transport fields the caller does not need. */
const toSenderError = (error: WhatsAppClientError): OutboundSenderError => ({
    code: error.code,
    message: error.message
});
