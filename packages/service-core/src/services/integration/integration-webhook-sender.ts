import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { IntegrationSendResult } from './integration-delivery-policy';
import { isNonPublicAddress } from './integration-webhook-url';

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

/** Resolves a host to every address it points at (the shape of `dns.lookup` with `all`). */
export type IntegrationAddressLookup = (
    hostname: string,
    callback: (error: NodeJS.ErrnoException | null, addresses: readonly LookupAddress[]) => void
) => void;

/** Code of the error raised when a webhook host resolves to a non-public address. */
export const INTEGRATION_SSRF_BLOCKED_CODE = 'EINTEGRATIONSSRFBLOCKED';

/** Node error codes and the class stored for them. */
const ERROR_CODE_CLASSES: Readonly<Record<string, string>> = {
    [INTEGRATION_SSRF_BLOCKED_CODE]: 'ssrf_blocked',
    ETIMEDOUT: 'timeout',
    ENOTFOUND: 'dns',
    EAI_AGAIN: 'dns',
    ECONNREFUSED: 'connection_refused',
    ECONNRESET: 'connection_reset',
    EPIPE: 'connection_reset',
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
 * Maps a send failure to a short class (`timeout`, `dns`, `tls`, `ssrf_blocked`,
 * ...). The message is never used: it can carry the URL or the peer's address.
 *
 * @param input - `{ error }`, what the transport raised.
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

function ssrfBlockedError(): NodeJS.ErrnoException {
    return Object.assign(new Error('Webhook host resolves to a non-public address'), {
        code: INTEGRATION_SSRF_BLOCKED_CODE
    });
}

const systemLookup: IntegrationAddressLookup = (hostname, callback) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) =>
        callback(error, addresses ?? [])
    );
};

/**
 * Builds the `lookup` the socket connects with. When `blockNonPublic` is set, EVERY
 * resolved address must be public or the lookup fails: the address checked is the
 * address connected to, so a second resolution (DNS rebinding) cannot slip a private
 * address in between a check and the connection.
 */
function connectionLookup(input: {
    readonly blockNonPublic: boolean;
    readonly lookup: IntegrationAddressLookup;
}): LookupFunction {
    return (hostname, options, callback) => {
        input.lookup(hostname, (error, addresses) => {
            if (error) return callback(error, '', 4);
            if (addresses.length === 0) {
                return callback(
                    Object.assign(new Error('No address'), { code: 'ENOTFOUND' }),
                    '',
                    4
                );
            }
            if (
                input.blockNonPublic &&
                addresses.some((entry) => isNonPublicAddress({ address: entry.address }))
            ) {
                return callback(ssrfBlockedError(), '', 4);
            }
            const family = options.family === 6 || options.family === 4 ? options.family : 0;
            const usable =
                family === 0 ? addresses : addresses.filter((entry) => entry.family === family);
            if (options.all) {
                // TYPE-WORKAROUND: Node's LookupFunction types only the single-address callback; with `all` it receives the list.
                (callback as unknown as (e: null, a: readonly LookupAddress[]) => void)(
                    null,
                    usable
                );
                return;
            }
            const [first] = usable;
            if (!first) {
                return callback(
                    Object.assign(new Error('No address'), { code: 'ENOTFOUND' }),
                    '',
                    4
                );
            }
            callback(null, first.address, first.family);
        });
    };
}

/** Input of {@link createIntegrationWebhookSender}. */
export interface CreateIntegrationWebhookSenderInput {
    /**
     * Refuse any host that resolves to (or is) a non-public address, checked on the
     * address the socket actually connects to. On in production.
     */
    readonly blockNonPublic: boolean;
    /** Resolver; defaults to `dns.lookup` with every address. Tests inject it. */
    readonly lookup?: IntegrationAddressLookup;
}

/**
 * The webhook sender: `node:http(s)` with a guarded `lookup` (no DNS-rebinding
 * window), a hard overall timeout, redirects NOT followed (a 3xx is a failed
 * attempt), the original Host header and TLS SNI kept, and the response body
 * discarded unread.
 *
 * @param input - Whether non-public addresses are blocked, and an optional resolver.
 * @returns The sender.
 */
export function createIntegrationWebhookSender(
    input: CreateIntegrationWebhookSenderInput
): IntegrationWebhookSender {
    const lookup = connectionLookup({
        blockNonPublic: input.blockNonPublic,
        lookup: input.lookup ?? systemLookup
    });
    return (request) =>
        new Promise<IntegrationSendResult>((resolve) => {
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const finish = (result: IntegrationSendResult) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(result);
            };
            let url: URL;
            try {
                url = new URL(request.url);
            } catch {
                finish({ kind: 'error', errorClass: 'invalid_url' });
                return;
            }
            const hostname = url.hostname.replace(/^\[|\]$/g, '');
            // A literal IP never goes through `lookup`: check it here.
            if (
                input.blockNonPublic &&
                isIP(hostname) !== 0 &&
                isNonPublicAddress({ address: hostname })
            ) {
                finish({ kind: 'error', errorClass: 'ssrf_blocked' });
                return;
            }
            const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
            // `request()` throws synchronously on a malformed option (an invalid header
            // value, a bad port): that is a failed attempt, never a rejection.
            let outgoing: ReturnType<typeof send>;
            try {
                outgoing = send(
                    {
                        method: 'POST',
                        protocol: url.protocol,
                        hostname,
                        port: url.port === '' ? undefined : Number(url.port),
                        path: `${url.pathname}${url.search}`,
                        headers: {
                            ...request.headers,
                            'Content-Length': String(Buffer.byteLength(request.body))
                        },
                        lookup,
                        agent: false
                    },
                    (response) => {
                        response.resume();
                        finish({ kind: 'response', status: response.statusCode ?? 0 });
                        outgoing.destroy();
                    }
                );
            } catch (error) {
                finish({ kind: 'error', errorClass: classifyIntegrationSendError({ error }) });
                return;
            }
            timer = setTimeout(() => {
                finish({ kind: 'error', errorClass: 'timeout' });
                outgoing.destroy();
            }, request.timeoutMs);
            outgoing.on('error', (error) => {
                finish({ kind: 'error', errorClass: classifyIntegrationSendError({ error }) });
            });
            outgoing.end(request.body);
        });
}
