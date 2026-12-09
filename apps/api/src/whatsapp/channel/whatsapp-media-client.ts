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
 * download's `Content-Length`, and on the bytes actually read. The token is
 * only placed in the `Authorization` header of an `https` request and is never
 * part of a returned error.
 *
 * @module whatsapp/channel/whatsapp-media-client
 */

import { z } from 'zod';
import type { WhatsAppFetch } from './whatsapp-client';

/** Graph API host. */
const GRAPH_HOST = 'https://graph.facebook.com';

/** Per-request timeout. */
const DEFAULT_TIMEOUT_MS = 10_000;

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

    const downloadMedia: WhatsAppMediaClient['downloadMedia'] = async ({ url, maxBytes }) => {
        if (!url.startsWith('https://')) {
            return { ok: false, error: { code: 'invalid_request' } };
        }
        let response: Response;
        try {
            response = await fetchImpl(url, {
                method: 'GET',
                headers,
                signal: AbortSignal.timeout(timeoutMs)
            });
        } catch (error) {
            return { ok: false, error: errorFromThrow(error) };
        }
        if (!response.ok) {
            return { ok: false, error: { code: 'http_error', status: response.status } };
        }
        const declared = Number(response.headers.get('Content-Length') ?? Number.NaN);
        if (Number.isFinite(declared) && declared > maxBytes) {
            await response.body?.cancel().catch(() => undefined);
            return { ok: false, error: { code: 'too_large', status: response.status } };
        }
        let bytes: Uint8Array;
        try {
            bytes = new Uint8Array(await response.arrayBuffer());
        } catch (error) {
            return { ok: false, error: errorFromThrow(error) };
        }
        if (bytes.byteLength > maxBytes) {
            return { ok: false, error: { code: 'too_large', status: response.status } };
        }
        return { ok: true, bytes };
    };

    return { getMediaInfo, downloadMedia };
}
