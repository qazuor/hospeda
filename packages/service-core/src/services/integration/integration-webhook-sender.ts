import type { IntegrationSendResult } from './integration-delivery-policy';

/** Input of an {@link IntegrationWebhookSender}. */
export interface IntegrationWebhookRequest {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    /** The raw JSON body, exactly the bytes that were signed. */
    readonly body: string;
    readonly timeoutMs: number;
}

/**
 * Sends one webhook POST and reports what came back. Never throws: a transport
 * failure is an `error` result with a short, value-free class. Never reads the
 * response body: it may echo personal data and it is never stored (spec 7.6).
 */
export type IntegrationWebhookSender = (
    request: IntegrationWebhookRequest
) => Promise<IntegrationSendResult>;

/** Node/undici error codes and the class stored for them. */
const ERROR_CODE_CLASSES: Readonly<Record<string, string>> = {
    ENOTFOUND: 'dns',
    EAI_AGAIN: 'dns',
    ECONNREFUSED: 'connection_refused',
    ECONNRESET: 'connection_reset',
    EHOSTUNREACH: 'host_unreachable',
    ENETUNREACH: 'host_unreachable',
    UND_ERR_CONNECT_TIMEOUT: 'timeout',
    UND_ERR_HEADERS_TIMEOUT: 'timeout',
    UND_ERR_BODY_TIMEOUT: 'timeout',
    UND_ERR_SOCKET: 'connection_reset'
};

/** The first string `code` along an error's `cause` chain. */
function errorCode(error: unknown): string | null {
    let current: unknown = error;
    for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
        const code = (current as { code?: unknown }).code;
        if (typeof code === 'string') return code;
        current = (current as { cause?: unknown }).cause;
    }
    return null;
}

/**
 * Maps a `fetch` failure to a short class (`timeout`, `dns`, `tls`, ...). The
 * message is never used: it can carry the URL or the peer's address.
 *
 * @param input - `{ error }`, what `fetch` threw.
 * @returns The class.
 */
export function classifyIntegrationSendError(input: { readonly error: unknown }): string {
    const { error } = input;
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
    const code = errorCode(error);
    if (code === null) return 'network';
    const mapped = ERROR_CODE_CLASSES[code];
    if (mapped) return mapped;
    if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) return 'tls';
    return 'network';
}

/**
 * The production sender: native `fetch`, a hard timeout, redirects NOT followed (a
 * 3xx is a failed attempt, and following it could leave the validated host), the
 * response body discarded unread.
 *
 * @param request - The URL, headers, raw body and timeout.
 * @returns The status, or the error class.
 */
export const fetchIntegrationWebhookSender: IntegrationWebhookSender = async (request) => {
    try {
        const response = await fetch(request.url, {
            method: 'POST',
            headers: request.headers,
            body: request.body,
            redirect: 'manual',
            signal: AbortSignal.timeout(request.timeoutMs)
        });
        try {
            await response.body?.cancel();
        } catch {
            // The status is already known; a body that cannot be discarded changes nothing.
        }
        return { kind: 'response', status: response.status };
    } catch (error) {
        return { kind: 'error', errorClass: classifyIntegrationSendError({ error }) };
    }
};
