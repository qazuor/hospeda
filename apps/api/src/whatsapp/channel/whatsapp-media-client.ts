/**
 * WhatsApp Cloud API media client (HOS-2923).
 *
 * Two calls, both authenticated with the System User token:
 * 1. `GET /{version}/{media-id}` resolves an inbound media id to a short-lived
 *    download URL plus its MIME type and size.
 * 2. `GET {url}` downloads the bytes.
 *
 * The bytes only ever live in memory (spec: the audio is never stored). The
 * size cap is enforced three times: on the size Meta declares, on the
 * download's `Content-Length`, and while the body streams in: the read is
 * cancelled the moment the running count passes the cap, so a body without
 * `Content-Length` that keeps emitting never buffers more than the cap.
 *
 * The download URL comes from Meta's answer, but the token must never leave
 * Meta's media CDN: the URL must be `https` on an allowlisted host
 * ({@link ALLOWED_MEDIA_HOSTS}), redirects are never followed by `fetch`
 * (`redirect: 'manual'`), and each `Location` is re-validated against the same
 * allowlist before it is requested, at most {@link MAX_REDIRECTS} times. The
 * token is never part of a returned error.
 *
 * @module whatsapp/channel/whatsapp-media-client
 */

import { z } from 'zod';
import type { WhatsAppFetch } from './whatsapp-client';

/** Graph API host. */
const GRAPH_HOST = 'https://graph.facebook.com';

/** Per-request timeout. */
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Hosts a media download may be served from. Meta's media reference documents
 * the URL only as an opaque, 5-minute `url`; every URL observed (Phase 0 and
 * the Cloud API examples) is on `lookaside.fbsbx.com`, and no other
 * `*.fbsbx.com` host is documented for media, so none is allowed. Add a host
 * here only with evidence that Meta serves media from it.
 */
export const ALLOWED_MEDIA_HOSTS: ReadonlySet<string> = new Set(['lookaside.fbsbx.com']);

/** Redirects followed by hand, each re-validated against the allowlist. */
const MAX_REDIRECTS = 3;

/** A Meta media id: digits and, defensively, URL-safe id characters. */
const MEDIA_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** The parts of the media-info answer that are read. */
const MediaInfoSchema = z.looseObject({
    url: z.string().url(),
    mime_type: z.string().min(1),
    file_size: z.number().int().nonnegative().optional()
});

/** Typed failure kinds of the media client. */
export type WhatsAppMediaErrorCode =
    | 'invalid_request'
    | 'not_found'
    | 'too_large'
    | 'timeout'
    | 'http_error'
    | 'invalid_response';

/** A typed media error. Never contains the token or the bytes. */
export interface WhatsAppMediaError {
    readonly code: WhatsAppMediaErrorCode;
    /** HTTP status, when a response was received. */
    readonly status?: number;
}

/** Result of {@link WhatsAppMediaClient.getMediaInfo}. */
export type WhatsAppMediaInfoResult =
    | {
          readonly ok: true;
          readonly url: string;
          readonly mimeType: string;
          /** Bytes, when Meta declares it. */
          readonly fileSize?: number;
      }
    | { readonly ok: false; readonly error: WhatsAppMediaError };

/** Result of {@link WhatsAppMediaClient.downloadMedia}. */
export type WhatsAppMediaDownloadResult =
    | { readonly ok: true; readonly bytes: Uint8Array }
    | { readonly ok: false; readonly error: WhatsAppMediaError };

/** Configuration for {@link createWhatsAppMediaClient}. */
export interface CreateWhatsAppMediaClientInput {
    /** System User access token (`HOSPEDA_WHATSAPP_ACCESS_TOKEN`). */
    readonly accessToken: string;
    /** Graph API version such as `v26.0` (`HOSPEDA_WHATSAPP_GRAPH_API_VERSION`). */
    readonly graphVersion: string;
    /** Injected `fetch`; defaults to the global one. */
    readonly fetchImpl?: WhatsAppFetch;
    /** Per-request timeout in milliseconds. */
    readonly timeoutMs?: number;
}

/** Public surface of the media client. */
export interface WhatsAppMediaClient {
    /** Resolves a media id to its download URL, MIME type and declared size. */
    readonly getMediaInfo: (input: {
        readonly mediaId: string;
    }) => Promise<WhatsAppMediaInfoResult>;
    /** Downloads at most `maxBytes` bytes from a URL `getMediaInfo` returned. */
    readonly downloadMedia: (input: {
        readonly url: string;
        readonly maxBytes: number;
    }) => Promise<WhatsAppMediaDownloadResult>;
}

/** Maps a thrown fetch error to a typed error. */
function errorFromThrow(error: unknown): WhatsAppMediaError {
    const name = error instanceof Error ? error.name : '';
    return name === 'TimeoutError' || name === 'AbortError'
        ? { code: 'timeout' }
        : { code: 'http_error' };
}

/** Tells whether the token may be sent to `url`: https, allowlisted host, no credentials, default port. */
export function isAllowedMediaUrl(url: string): boolean {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return false;
    }
    return (
        parsed.protocol === 'https:' &&
        ALLOWED_MEDIA_HOSTS.has(parsed.hostname) &&
        parsed.username === '' &&
        parsed.password === '' &&
        parsed.port === ''
    );
}

/** Outcome of one media request: a response or a typed error, tagged. */
type MediaRequestOutcome =
    | { readonly kind: 'response'; readonly response: Response }
    | { readonly kind: 'error'; readonly error: WhatsAppMediaError };

/** Concatenates the chunks read from a body. */
function joinChunks(chunks: readonly Uint8Array[], total: number): Uint8Array {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes;
}

/**
 * Reads a body while counting, cancelling the stream as soon as it passes
 * `maxBytes`, so an endless body is never buffered past the cap.
 */
async function readCapped(input: {
    readonly response: Response;
    readonly maxBytes: number;
}): Promise<WhatsAppMediaDownloadResult> {
    const { response, maxBytes } = input;
    if (response.body === null) return { ok: true, bytes: new Uint8Array() };
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => undefined);
                return { ok: false, error: { code: 'too_large', status: response.status } };
            }
            chunks.push(value);
        }
    } catch (error) {
        return { ok: false, error: errorFromThrow(error) };
    }
    return { ok: true, bytes: joinChunks(chunks, total) };
}

/**
 * Creates the media client.
 *
 * @param input - {@link CreateWhatsAppMediaClientInput}
 * @returns A {@link WhatsAppMediaClient}.
 *
 * @example
 * ```ts
 * const media = createWhatsAppMediaClient({ accessToken, graphVersion: 'v26.0' });
 * const info = await media.getMediaInfo({ mediaId });
 * if (info.ok) await media.downloadMedia({ url: info.url, maxBytes: 1_048_576 });
 * ```
 */
export function createWhatsAppMediaClient(
    input: CreateWhatsAppMediaClientInput
): WhatsAppMediaClient {
    const fetchImpl: WhatsAppFetch = input.fetchImpl ?? ((url, init) => fetch(url, init));
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const headers = { Authorization: `Bearer ${input.accessToken}` };

    const getMediaInfo: WhatsAppMediaClient['getMediaInfo'] = async ({ mediaId }) => {
        if (!MEDIA_ID_PATTERN.test(mediaId)) {
            return { ok: false, error: { code: 'invalid_request' } };
        }
        let response: Response;
        try {
            response = await fetchImpl(`${GRAPH_HOST}/${input.graphVersion}/${mediaId}`, {
                method: 'GET',
                headers,
                signal: AbortSignal.timeout(timeoutMs)
            });
        } catch (error) {
            return { ok: false, error: errorFromThrow(error) };
        }
        if (!response.ok) {
            const code = response.status === 404 ? 'not_found' : 'http_error';
            return { ok: false, error: { code, status: response.status } };
        }
        const parsed = MediaInfoSchema.safeParse(await response.json().catch(() => undefined));
        if (!parsed.success) {
            return { ok: false, error: { code: 'invalid_response', status: response.status } };
        }
        return {
            ok: true,
            url: parsed.data.url,
            mimeType: parsed.data.mime_type,
            ...(parsed.data.file_size === undefined ? {} : { fileSize: parsed.data.file_size })
        };
    };

    /** One request toward an allowlisted URL, redirects returned, not followed. */
    const requestMedia = async (url: string): Promise<MediaRequestOutcome> => {
        try {
            const response = await fetchImpl(url, {
                method: 'GET',
                headers,
                redirect: 'manual',
                signal: AbortSignal.timeout(timeoutMs)
            });
            return { kind: 'response', response };
        } catch (error) {
            return { kind: 'error', error: errorFromThrow(error) };
        }
    };

    const downloadMedia: WhatsAppMediaClient['downloadMedia'] = async ({ url, maxBytes }) => {
        let target = url;
        let response: Response | undefined;
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            // The token goes only to an allowlisted host, on every hop.
            if (!isAllowedMediaUrl(target)) {
                return { ok: false, error: { code: 'invalid_request' } };
            }
            const answer = await requestMedia(target);
            // Tagged result, never `instanceof Response`: the global `Response`
            // can be replaced at runtime (e.g. by @hono/node-server), which made
            // every real response look like an error.
            if (answer.kind === 'error') return { ok: false, error: answer.error };
            const current = answer.response;
            const location = current.headers.get('Location');
            if (current.status < 300 || current.status >= 400 || location === null) {
                response = current;
                break;
            }
            await current.body?.cancel().catch(() => undefined);
            try {
                target = new URL(location, target).toString();
            } catch {
                return { ok: false, error: { code: 'invalid_response', status: current.status } };
            }
        }
        if (response === undefined) {
            return { ok: false, error: { code: 'http_error' } };
        }
        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined);
            return { ok: false, error: { code: 'http_error', status: response.status } };
        }
        const declared = Number(response.headers.get('Content-Length') ?? Number.NaN);
        if (Number.isFinite(declared) && declared > maxBytes) {
            await response.body?.cancel().catch(() => undefined);
            return { ok: false, error: { code: 'too_large', status: response.status } };
        }
        return readCapped({ response, maxBytes });
    };

    return { getMediaInfo, downloadMedia };
}
