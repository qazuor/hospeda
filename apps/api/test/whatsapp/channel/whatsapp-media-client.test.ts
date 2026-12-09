/**
 * WhatsApp media client (HOS-2923): resolving a media id to its URL and
 * downloading the bytes, with the size cap enforced before and during the
 * download. `fetch` is a fake; no network.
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
});
