/**
 * WhatsApp media client (HOS-2923): resolving a media id to its URL and
 * downloading the bytes, with the size cap enforced before and during the
 * download (streamed, cancelled at the cap) and the token sent only to the
 * allowlisted media host, redirects included. `fetch` is a fake; no network.
 */
import { describe, expect, it, vi } from 'vitest';
import { createWhatsAppMediaClient } from '../../../src/whatsapp/channel/whatsapp-media-client';

const CONFIG = { accessToken: 'token-x', graphVersion: 'v26.0' } as const;
const MEDIA_URL = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1';

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' }
    });
}

describe('getMediaInfo', () => {
    it('resolves the media id through the Graph API with the bearer token', async () => {
        // Arrange
        const fetchImpl = vi.fn(async () =>
            jsonResponse({
                url: MEDIA_URL,
                mime_type: 'audio/ogg; codecs=opus',
                file_size: 18_000,
                id: 'media-1'
            })
        );
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const result = await client.getMediaInfo({ mediaId: 'media-1' });

        // Assert
        expect(result).toEqual({
            ok: true,
            url: MEDIA_URL,
            mimeType: 'audio/ogg; codecs=opus',
            fileSize: 18_000
        });
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('https://graph.facebook.com/v26.0/media-1');
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-x');
    });

    it('answers not_found on a 404 and never echoes the token', async () => {
        // Arrange
        const fetchImpl = vi.fn(async () => jsonResponse({ error: { code: 100 } }, 404));
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const result = await client.getMediaInfo({ mediaId: 'gone' });

        // Assert
        expect(result).toMatchObject({ ok: false, error: { code: 'not_found', status: 404 } });
        expect(JSON.stringify(result)).not.toContain('token-x');
    });

    it('answers invalid_response when the answer has no URL', async () => {
        // Arrange
        const fetchImpl = vi.fn(async () => jsonResponse({ id: 'media-1' }));
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act + Assert
        expect(await client.getMediaInfo({ mediaId: 'media-1' })).toMatchObject({
            ok: false,
            error: { code: 'invalid_response' }
        });
    });

    it('rejects a media id that is not a plain id (no path injection)', async () => {
        // Arrange
        const fetchImpl = vi.fn();
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const result = await client.getMediaInfo({ mediaId: '../me/accounts' });

        // Assert
        expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('answers timeout when the request is aborted by its timer', async () => {
        // Arrange
        const fetchImpl = vi.fn(async () => {
            throw new DOMException('timed out', 'TimeoutError');
        });
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act + Assert
        expect(await client.getMediaInfo({ mediaId: 'media-1' })).toMatchObject({
            ok: false,
            error: { code: 'timeout' }
        });
    });
});

describe('downloadMedia', () => {
    it('downloads the bytes with the bearer token', async () => {
        // Arrange
        const bytes = new Uint8Array([79, 103, 103, 83, 1, 2, 3]);
        const fetchImpl = vi.fn(async () => new Response(bytes, { status: 200 }));
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const result = await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 });

        // Assert
        expect(result).toEqual({ ok: true, bytes });
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(MEDIA_URL);
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-x');
        expect(init.redirect).toBe('manual');
    });

    it('stops reading an endless body without Content-Length as soon as it passes the cap', async () => {
        // Arrange: a stream that would emit 100 KB chunks forever.
        let pulled = 0;
        let cancelled = false;
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                pulled += 1;
                controller.enqueue(new Uint8Array(100_000));
            },
            cancel() {
                cancelled = true;
            }
        });
        const fetchImpl = vi.fn(async () => new Response(body, { status: 200 }));
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const result = await client.downloadMedia({ url: MEDIA_URL, maxBytes: 250_000 });

        // Assert
        expect(result).toMatchObject({ ok: false, error: { code: 'too_large' } });
        expect(cancelled).toBe(true);
        expect(pulled).toBeLessThanOrEqual(5);
    });

    it('never sends the token to a host outside the allowlist', async () => {
        // Arrange
        const fetchImpl = vi.fn();
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const results = await Promise.all(
            [
                'https://evil.example/x',
                'https://lookaside.fbsbx.com.evil.example/x',
                'https://other.fbsbx.com/x',
                'https://user:pw@lookaside.fbsbx.com/x',
                'https://lookaside.fbsbx.com:8443/x'
            ].map((url) => client.downloadMedia({ url, maxBytes: 1_000 }))
        );

        // Assert
        for (const result of results) {
            expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
        }
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses a redirect to a foreign host without sending it the token', async () => {
        // Arrange
        const fetchImpl = vi.fn(
            async () =>
                new Response(null, {
                    status: 302,
                    headers: { Location: 'https://evil.example/steal' }
                })
        );
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const result = await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 });

        // Assert
        expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe(MEDIA_URL);
    });

    it('follows a redirect that stays on the allowlisted host', async () => {
        // Arrange
        const bytes = new Uint8Array([1, 2, 3]);
        const fetchImpl = vi
            .fn()
            .mockResolvedValueOnce(
                new Response(null, { status: 302, headers: { Location: '/whatsapp_business/b' } })
            )
            .mockResolvedValueOnce(new Response(bytes, { status: 200 }));
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const result = await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 });

        // Assert
        expect(result).toEqual({ ok: true, bytes });
        expect(fetchImpl.mock.calls[1]?.[0]).toBe(
            'https://lookaside.fbsbx.com/whatsapp_business/b'
        );
    });

    it('gives up after too many redirects', async () => {
        // Arrange
        const fetchImpl = vi.fn(
            async () => new Response(null, { status: 302, headers: { Location: MEDIA_URL } })
        );
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act + Assert
        expect(await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 })).toMatchObject({
            ok: false,
            error: { code: 'http_error' }
        });
        expect(fetchImpl).toHaveBeenCalledTimes(4);
    });

    it('refuses before reading the body when Content-Length is over the cap', async () => {
        // Arrange
        const fetchImpl = vi.fn(
            async () =>
                new Response(new Uint8Array(10), {
                    status: 200,
                    headers: { 'Content-Length': '5000' }
                })
        );
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act + Assert
        expect(await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 })).toMatchObject({
            ok: false,
            error: { code: 'too_large' }
        });
    });

    it('refuses a body that turns out larger than the cap', async () => {
        // Arrange
        const fetchImpl = vi.fn(async () => new Response(new Uint8Array(1_001), { status: 200 }));
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act + Assert
        expect(await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 })).toMatchObject({
            ok: false,
            error: { code: 'too_large' }
        });
    });

    it('never sends the token to a non-https URL', async () => {
        // Arrange
        const fetchImpl = vi.fn();
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act
        const result = await client.downloadMedia({
            url: 'http://evil.example/x',
            maxBytes: 1_000
        });

        // Assert
        expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('answers http_error on a non-OK download', async () => {
        // Arrange
        const fetchImpl = vi.fn(async () => new Response('nope', { status: 500 }));
        const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

        // Act + Assert
        expect(await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 })).toMatchObject({
            ok: false,
            error: { code: 'http_error', status: 500 }
        });
    });

    describe('when the global Response is not the one fetch returns', () => {
        /**
         * A response that is NOT `instanceof Response`, like the one a patched
         * global (@hono/node-server) leaves in production.
         */
        class ForeignResponse {
            readonly ok: boolean;
            readonly headers: Headers;
            readonly body: ReadableStream<Uint8Array> | null;
            constructor(
                readonly status: number,
                bytes: Uint8Array,
                headers: Record<string, string> = {}
            ) {
                this.ok = status >= 200 && status < 300;
                this.headers = new Headers(headers);
                this.body = new ReadableStream<Uint8Array>({
                    start(controller) {
                        controller.enqueue(bytes);
                        controller.close();
                    }
                });
            }
        }
        const asFetched = (value: ForeignResponse): Response => value as unknown as Response;

        it('downloads the bytes instead of treating the response as an error', async () => {
            // Arrange
            const payload = new Uint8Array([1, 2, 3, 4]);
            const foreign = new ForeignResponse(200, payload);
            expect(foreign).not.toBeInstanceOf(Response);
            const fetchImpl = vi.fn(async () => asFetched(foreign));
            const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

            // Act
            const result = await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 });

            // Assert
            expect(result).toEqual({ ok: true, bytes: payload });
        });

        it('follows a redirect carried by such a response', async () => {
            // Arrange
            const fetchImpl = vi
                .fn()
                .mockResolvedValueOnce(
                    asFetched(
                        new ForeignResponse(302, new Uint8Array(), {
                            Location: 'https://lookaside.fbsbx.com/other?mid=2'
                        })
                    )
                )
                .mockResolvedValueOnce(asFetched(new ForeignResponse(200, new Uint8Array([9]))));
            const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

            // Act
            const result = await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 });

            // Assert
            expect(result).toEqual({ ok: true, bytes: new Uint8Array([9]) });
            expect(fetchImpl).toHaveBeenCalledTimes(2);
        });

        it('still reports a typed error when fetch throws', async () => {
            // Arrange
            const fetchImpl = vi.fn(async () => {
                throw new TypeError('network down');
            });
            const client = createWhatsAppMediaClient({ ...CONFIG, fetchImpl });

            // Act
            const result = await client.downloadMedia({ url: MEDIA_URL, maxBytes: 1_000 });

            // Assert
            expect(result.ok).toBe(false);
            if (!result.ok) expect(typeof result.error.code).toBe('string');
        });
    });
});
