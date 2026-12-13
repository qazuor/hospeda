/**
 * WhatsApp Cloud API client (HOS-2185 T-020, spec §6.8).
 *
 * A thin wrapper over the Graph API `messages` endpoint: send text, send
 * interactive reply buttons, mark an inbound message as read, show the typing
 * indicator and react to an inbound message with an emoji. Native
 * `fetch` only; `fetch`, `sleep` and the config are injected so the client is
 * testable without a network. The access token is only ever placed in the
 * `Authorization` header: it is never logged and never part of a returned
 * error.
 *
 * Callers pass `to` already in the Graph form (see `toGraphRecipient`).
 *
 * @module whatsapp/channel/whatsapp-client
 */

import { z } from 'zod';
import { allowListRecipientVariants } from './phone';
import { type WhatsAppListMessage, WhatsAppListMessageSchema } from './whatsapp-list';

/** Maximum send attempts (the first call plus retries) on a rate limit. */
const MAX_ATTEMPTS = 3;

/** Backoff base: the wait before retry `n` is `4^n` seconds (4 s, 16 s). */
const BACKOFF_BASE_SECONDS = 4;

/** Per-request timeout. */
const DEFAULT_TIMEOUT_MS = 10_000;

/** Graph API host. */
const GRAPH_HOST = 'https://graph.facebook.com';

/**
 * Meta error codes by meaning. Isolated here so a change in Meta's catalogue
 * touches one place. Source: WhatsApp Cloud API "Error codes" reference.
 */
const RATE_LIMIT_CODES: ReadonlySet<number> = new Set([
    4, // app-level call limit
    80007, // WhatsApp Business Management rate limit
    130429, // Cloud API throughput limit
    131048, // spam rate limit
    131056 // business/consumer pair rate limit
]);
/** 24 h customer-service window closed ("re-engagement message"). */
const WINDOW_CLOSED_CODES: ReadonlySet<number> = new Set([131047]);
/** Recipient cannot receive messages / is not a WhatsApp user. */
const INVALID_RECIPIENT_CODES: ReadonlySet<number> = new Set([131026, 131030, 131021]);
/**
 * Recipient not on a test number's allow list. Only a test number answers it,
 * and for an Argentine mobile it also means "wrong form" (HOS-2798), so the
 * send is retried with {@link allowListRecipientVariants}.
 */
const ALLOW_LIST_MISS_CODE = 131030;

/** Typed failure kinds returned by the client. */
export type WhatsAppClientErrorCode =
    | 'rate_limited'
    | 'window_closed'
    | 'invalid_recipient'
    | 'invalid_request'
    | 'unknown';

/** A typed client error. Never contains secret material. */
export interface WhatsAppClientError {
    readonly code: WhatsAppClientErrorCode;
    readonly message: string;
    /** HTTP status, when a response was received. */
    readonly status?: number;
    /** Meta's numeric error code, when the response carried one. */
    readonly metaCode?: number;
}

/** Result of a send call. */
export type WhatsAppSendResult =
    | { readonly ok: true; readonly wamid: string }
    | { readonly ok: false; readonly error: WhatsAppClientError };

/** Result of {@link WhatsAppClient.markAsRead}. */
export type WhatsAppMarkReadResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly error: WhatsAppClientError };

/** Result of {@link WhatsAppClient.showTypingIndicator}. */
export type WhatsAppTypingResult = WhatsAppMarkReadResult;

/** Minimal `fetch` shape the client needs. */
export type WhatsAppFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Configuration for {@link createWhatsAppClient}. */
export interface CreateWhatsAppClientInput {
    /** System User access token (`HOSPEDA_WHATSAPP_ACCESS_TOKEN`). */
    readonly accessToken: string;
    /** Phone number id (`HOSPEDA_WHATSAPP_PHONE_NUMBER_ID`). */
    readonly phoneNumberId: string;
    /** Graph API version such as `v26.0` (`HOSPEDA_WHATSAPP_GRAPH_API_VERSION`). */
    readonly graphVersion: string;
    /** Injected `fetch`; defaults to the global one. */
    readonly fetchImpl?: WhatsAppFetch;
    /** Injected sleep (milliseconds); defaults to a timer. */
    readonly sleep?: (ms: number) => Promise<void>;
    /** Per-request timeout in milliseconds. */
    readonly timeoutMs?: number;
}

/** Public surface of the client. */
export interface WhatsAppClient {
    /** Sends a plain text message. */
    readonly sendText: (input: {
        readonly to: string;
        readonly body: string;
    }) => Promise<WhatsAppSendResult>;
    /** Sends an interactive message with up to 3 reply buttons. */
    readonly sendReplyButtons: (input: {
        readonly to: string;
        readonly body: string;
        readonly buttons: readonly { readonly id: string; readonly title: string }[];
    }) => Promise<WhatsAppSendResult>;
    /**
     * Sends an interactive list message (HOS-2971 «menu»): a body, the button
     * that opens the list and one section of up to 10 rows.
     */
    readonly sendList: (
        input: WhatsAppListMessage & { readonly to: string }
    ) => Promise<WhatsAppSendResult>;
    /** Marks an inbound message as read. */
    readonly markAsRead: (input: { readonly wamid: string }) => Promise<WhatsAppMarkReadResult>;
    /**
     * Marks an inbound message as read AND shows the typing indicator to its
     * sender. Meta hides the indicator when the next message is sent or after
     * about 25 s, whichever comes first. One attempt only (no rate-limit
     * retry): a late indicator after the reply would be worse than none.
     */
    readonly showTypingIndicator: (input: {
        readonly wamid: string;
    }) => Promise<WhatsAppTypingResult>;
    /**
     * Reacts to a message with one emoji. No rate-limit retry; the test-number
     * allow-list variants are still tried, as for any send.
     */
    readonly sendReaction: (input: {
        readonly to: string;
        readonly wamid: string;
        readonly emoji: string;
    }) => Promise<WhatsAppSendResult>;
    /**
     * Removes the reaction this business put on a message (Cloud API: a reaction
     * message with an empty `emoji`). Same send semantics as {@link sendReaction}.
     */
    readonly removeReaction: (input: {
        readonly to: string;
        readonly wamid: string;
    }) => Promise<WhatsAppSendResult>;
}

/** Meta limit: characters in the body of an interactive reply-button message. */
export const WHATSAPP_BUTTON_BODY_LIMIT = 1024;

/** Meta limit: characters in a reply-button title. */
export const WHATSAPP_BUTTON_TITLE_LIMIT = 20;

/** Meta limit: reply buttons per interactive message. */
export const WHATSAPP_MAX_BUTTONS = 3;

const toSchema = z.string().min(1);
const sendListSchema = WhatsAppListMessageSchema.extend({ to: toSchema });
const sendTextSchema = z.object({ to: toSchema, body: z.string().min(1).max(4096) });
const sendButtonsSchema = z.object({
    to: toSchema,
    body: z.string().min(1).max(WHATSAPP_BUTTON_BODY_LIMIT),
    buttons: z
        .array(
            z.object({
                id: z.string().min(1).max(256),
                title: z.string().min(1).max(WHATSAPP_BUTTON_TITLE_LIMIT)
            })
        )
        .min(1)
        .max(WHATSAPP_MAX_BUTTONS)
});
const markReadSchema = z.object({ wamid: z.string().min(1) });
const reactionSchema = z.object({
    to: toSchema,
    wamid: z.string().min(1),
    emoji: z.string().min(1).max(16)
});
const removeReactionSchema = z.object({ to: toSchema, wamid: z.string().min(1) });

const sendResponseSchema = z.object({
    messages: z.array(z.object({ id: z.string().min(1) })).min(1)
});

const errorBodySchema = z.object({
    error: z.object({ code: z.number().optional(), message: z.string().optional() })
});

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

/** Maps a failed response to a typed error. */
function classifyError(input: {
    readonly status: number;
    readonly metaCode: number | undefined;
    readonly message: string;
}): WhatsAppClientError {
    const { status, metaCode, message } = input;
    const base = { message, status, ...(metaCode === undefined ? {} : { metaCode }) };
    if (status === 429 || (metaCode !== undefined && RATE_LIMIT_CODES.has(metaCode))) {
        return { code: 'rate_limited', ...base };
    }
    if (metaCode !== undefined && WINDOW_CLOSED_CODES.has(metaCode)) {
        return { code: 'window_closed', ...base };
    }
    if (metaCode !== undefined && INVALID_RECIPIENT_CODES.has(metaCode)) {
        return { code: 'invalid_recipient', ...base };
    }
    return { code: 'unknown', ...base };
}

/**
 * Creates a WhatsApp Cloud API client.
 *
 * @param input - Token, phone number id, Graph version and injectable I/O.
 * @returns The client.
 *
 * @example
 * ```ts
 * const client = createWhatsAppClient({
 *   accessToken: env.HOSPEDA_WHATSAPP_ACCESS_TOKEN,
 *   phoneNumberId: env.HOSPEDA_WHATSAPP_PHONE_NUMBER_ID,
 *   graphVersion: env.HOSPEDA_WHATSAPP_GRAPH_API_VERSION
 * });
 * const sent = await client.sendText({ to: '5493442123456', body: 'Hola' });
 * ```
 */
export function createWhatsAppClient(input: CreateWhatsAppClientInput): WhatsAppClient {
    const fetchImpl: WhatsAppFetch = input.fetchImpl ?? ((url, init) => fetch(url, init));
    const sleep = input.sleep ?? defaultSleep;
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const url = `${GRAPH_HOST}/${input.graphVersion}/${input.phoneNumberId}/messages`;

    /**
     * POSTs a payload, retrying only on rate limits (unless `retry` is false).
     * Returns the parsed body or a typed error.
     */
    const post = async (
        payload: Record<string, unknown>,
        retry = true
    ): Promise<
        | { readonly ok: true; readonly json: unknown }
        | { readonly ok: false; readonly error: WhatsAppClientError }
    > => {
        for (let attempt = 1; ; attempt++) {
            let response: Response;
            try {
                response = await fetchImpl(url, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${input.accessToken}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(payload),
                    signal: AbortSignal.timeout(timeoutMs)
                });
            } catch (error) {
                const name = error instanceof Error ? error.name : 'Error';
                return {
                    ok: false,
                    error: { code: 'unknown', message: `Request failed (${name})` }
                };
            }

            const json: unknown = await response.json().catch(() => undefined);
            if (response.ok) return { ok: true, json };

            const parsed = errorBodySchema.safeParse(json);
            const metaCode = parsed.success ? parsed.data.error.code : undefined;
            const message = (parsed.success && parsed.data.error.message) || 'WhatsApp API error';
            const error = classifyError({ status: response.status, metaCode, message });

            if (retry && error.code === 'rate_limited' && attempt < MAX_ATTEMPTS) {
                await sleep(BACKOFF_BASE_SECONDS ** attempt * 1000);
                continue;
            }
            return { ok: false, error };
        }
    };

    const invalid = (error: z.ZodError): { ok: false; error: WhatsAppClientError } => ({
        ok: false,
        error: { code: 'invalid_request', message: error.issues[0]?.message ?? 'Invalid request' }
    });

    const sendOnce = async (
        payload: Record<string, unknown>,
        retry = true
    ): Promise<WhatsAppSendResult> => {
        const result = await post(payload, retry);
        if (!result.ok) return result;
        const parsed = sendResponseSchema.safeParse(result.json);
        if (!parsed.success) {
            return { ok: false, error: { code: 'unknown', message: 'Unexpected response shape' } };
        }
        return { ok: true, wamid: parsed.data.messages[0]?.id ?? '' };
    };

    const isAllowListMiss = (result: WhatsAppSendResult): boolean =>
        !result.ok && result.error.metaCode === ALLOW_LIST_MISS_CODE;

    /**
     * Sends once; on an allow-list miss for an Argentine mobile, retries with
     * each `15` form. A variant rejected as an invalid recipient (any code: a
     * wrong area-code split may answer 131026 rather than 131030) moves on to
     * the next one; any other result, success or not, ends the loop. When no
     * variant gets through, the first failure is returned unchanged.
     */
    const send = async (
        payload: Record<string, unknown> & { readonly to: string },
        retryOnRateLimit = true
    ): Promise<WhatsAppSendResult> => {
        const first = await sendOnce(payload, retryOnRateLimit);
        if (!isAllowListMiss(first)) return first;
        for (const to of allowListRecipientVariants({ recipient: payload.to })) {
            const retry = await sendOnce({ ...payload, to }, retryOnRateLimit);
            if (retry.ok || retry.error.code !== 'invalid_recipient') return retry;
        }
        return first;
    };

    return {
        async sendText(args) {
            const parsed = sendTextSchema.safeParse(args);
            if (!parsed.success) return invalid(parsed.error);
            return send({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: parsed.data.to,
                type: 'text',
                text: { body: parsed.data.body }
            });
        },

        async sendReplyButtons(args) {
            const parsed = sendButtonsSchema.safeParse(args);
            if (!parsed.success) return invalid(parsed.error);
            return send({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: parsed.data.to,
                type: 'interactive',
                interactive: {
                    type: 'button',
                    body: { text: parsed.data.body },
                    action: {
                        buttons: parsed.data.buttons.map((b) => ({
                            type: 'reply',
                            reply: { id: b.id, title: b.title }
                        }))
                    }
                }
            });
        },

        async sendList(args) {
            const parsed = sendListSchema.safeParse(args);
            if (!parsed.success) return invalid(parsed.error);
            const { to, body, buttonText, sectionTitle, rows } = parsed.data;
            return send({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to,
                type: 'interactive',
                interactive: {
                    type: 'list',
                    body: { text: body },
                    action: {
                        button: buttonText,
                        sections: [
                            {
                                title: sectionTitle,
                                rows: rows.map((row) => ({
                                    id: row.id,
                                    title: row.title,
                                    ...(row.description ? { description: row.description } : {})
                                }))
                            }
                        ]
                    }
                }
            });
        },

        async markAsRead(args) {
            const parsed = markReadSchema.safeParse(args);
            if (!parsed.success) return invalid(parsed.error);
            const result = await post({
                messaging_product: 'whatsapp',
                status: 'read',
                message_id: parsed.data.wamid
            });
            return result.ok ? { ok: true } : result;
        },

        async showTypingIndicator(args) {
            const parsed = markReadSchema.safeParse(args);
            if (!parsed.success) return invalid(parsed.error);
            const result = await post(
                {
                    messaging_product: 'whatsapp',
                    status: 'read',
                    message_id: parsed.data.wamid,
                    typing_indicator: { type: 'text' }
                },
                false
            );
            return result.ok ? { ok: true } : result;
        },

        async sendReaction(args) {
            const parsed = reactionSchema.safeParse(args);
            if (!parsed.success) return invalid(parsed.error);
            return send(
                {
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to: parsed.data.to,
                    type: 'reaction',
                    reaction: { message_id: parsed.data.wamid, emoji: parsed.data.emoji }
                },
                false
            );
        },

        async removeReaction(args) {
            const parsed = removeReactionSchema.safeParse(args);
            if (!parsed.success) return invalid(parsed.error);
            return send(
                {
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to: parsed.data.to,
                    type: 'reaction',
                    // An empty emoji is how the Cloud API takes a reaction back.
                    reaction: { message_id: parsed.data.wamid, emoji: '' }
                },
                false
            );
        }
    };
}
