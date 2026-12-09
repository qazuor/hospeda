// @vitest-environment node
//
// satori + resvg (inside @vercel/og) rasterise the SVG to PNG using a WASM
// module that only initialises under a real Node environment — not jsdom (the
// global default). Without this override the endpoint emits the intermediate
// SVG and the PNG-byte assertions fail. Fonts and the remote photo are served by a
// stubbed `fetch` (test/fixtures/fonts), so the test needs no network.

/**
 * @fileoverview
 * Unit tests for the dynamic OG image endpoint (src/pages/api/og.ts).
 *
 * SPEC-157 REQ-1: social platforms (Facebook, X, LinkedIn, WhatsApp) reject SVG
 * for Open Graph previews. The endpoint MUST return a real PNG at 1200x630.
 *
 * Strategy: call the GET handler directly with a stub APIContext that only
 * carries the `url` (the only field the handler reads), then assert on the
 * response Content-Type and the raw bytes of the body:
 *  - Content-Type is image/png.
 *  - The body starts with the 8-byte PNG signature.
 *  - The IHDR chunk declares 1200x630 dimensions.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OG_FONT_URLS } from '../../../src/lib/og-template';
import { GET } from '../../../src/pages/api/og';

/** Minimal APIContext stub — the handler only reads `url.searchParams`. */
function buildContext(search = '?title=Test+Title&description=Hello'): Parameters<typeof GET>[0] {
    return { url: new URL(`http://localhost/api/og${search}`) } as Parameters<typeof GET>[0];
}

/**
 * Calls the handler and retries once the font cache has been reset by a
 * failed download: a `text/plain` 500 means one of the four font downloads
 * lost the race, and the next request re-downloads. `search` `undefined`
 * keeps `buildContext`'s default; an empty string is forwarded as-is.
 */
async function getOg(search?: string): Promise<Response> {
    let response = await GET(buildContext(search));
    let attempts = 1;
    while (response.headers.get('Content-Type') !== 'image/png' && attempts < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        response = await GET(buildContext(search));
        attempts += 1;
    }
    return response;
}

/** The 8-byte PNG file signature. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Fixture font served in place of the four fontsource CDN downloads, and a
 * 1x1 PNG served in place of the remote photo satori fetches for the PHOTO card.
 * Any other fetch fails loudly so the suite can never depend on the network.
 */
const FONT_FIXTURE = readFileSync(
    fileURLToPath(new URL('../../fixtures/fonts/Quicksand-Regular.ttf', import.meta.url))
);
const PIXEL_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
);
const FONT_URLS: ReadonlySet<string> = new Set(Object.values(OG_FONT_URLS));
const PHOTO_URL_PREFIX = 'https://images.pexels.com/';

const fetchedUrls: string[] = [];

beforeAll(() => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL): Promise<Response> => {
        const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        fetchedUrls.push(url);
        if (FONT_URLS.has(url)) {
            return new Response(new Uint8Array(FONT_FIXTURE), { status: 200 });
        }
        if (url.startsWith(PHOTO_URL_PREFIX)) {
            return new Response(new Uint8Array(PIXEL_PNG), {
                status: 200,
                headers: { 'Content-Type': 'image/png' }
            });
        }
        throw new Error(`Unexpected network fetch in og.test.ts: ${url}`);
    });
});

afterAll(() => {
    vi.unstubAllGlobals();
});

describe('og.ts — GET handler (SPEC-157 REQ-1)', { timeout: 30_000 }, () => {
    it('returns Content-Type image/png', async () => {
        const response = await getOg();
        expect(response.headers.get('Content-Type')).toBe('image/png');
    });

    it('returns a non-empty body that starts with the PNG signature', async () => {
        const response = await getOg();
        const bytes = new Uint8Array(await response.arrayBuffer());

        expect(bytes.byteLength).toBeGreaterThan(0);
        expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
    });

    it('renders the image at 1200x630 pixels (IHDR chunk)', async () => {
        const response = await getOg();
        const bytes = new Uint8Array(await response.arrayBuffer());
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

        // PNG layout: 8-byte signature, then the IHDR chunk. Width and height
        // are big-endian uint32 at byte offsets 16 and 20 respectively.
        const width = view.getUint32(16);
        const height = view.getUint32(20);

        expect(width).toBe(1200);
        expect(height).toBe(630);
    });

    it('still returns a PNG when no query params are supplied', async () => {
        const response = await getOg('');
        expect(response.headers.get('Content-Type')).toBe('image/png');

        const bytes = new Uint8Array(await response.arrayBuffer());
        expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
    });

    it('renders a BRAND card (no image) as a 1200x630 PNG', async () => {
        const response = await getOg(
            '?title=Tu+escapada+empieza+ac%C3%A1&description=Los+mejores+alojamientos&tagline=Descubr%C3%AD+el+Litoral'
        );
        const bytes = new Uint8Array(await response.arrayBuffer());
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
        expect(view.getUint32(16)).toBe(1200);
        expect(view.getUint32(20)).toBe(630);
    });

    it('renders a PHOTO card (with image) as a 1200x630 PNG', async () => {
        const image = encodeURIComponent(
            'https://images.pexels.com/photos/338504/pexels-photo-338504.jpeg?auto=compress&w=1200'
        );
        const response = await getOg(
            `?title=Para%C3%ADso+Natural+Hotel&type=Alojamiento&image=${image}&subtitle=Ubajay&rating=4.8`
        );
        const bytes = new Uint8Array(await response.arrayBuffer());
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
        expect(view.getUint32(16)).toBe(1200);
        expect(view.getUint32(20)).toBe(630);
    });
});
