/**
 * @file video-body-limit.test.ts
 * @description HOS-3066 — the venue and experience own-video uploads get the video ceiling.
 *
 * The global body cap (10 MiB) runs before any route, so an upload route that the middleware
 * does not classify as video dies at 10 MiB even though it announces 50 MiB. These tests run the
 * real middleware over a minimal app and send real MP4-shaped bodies: one between the two
 * ceilings must reach the route, one above the video ceiling must be refused with the upload
 * error, and a non-upload path keeps the global cap.
 *
 * Sizes are absolute on purpose so a silent change of the shared constant is caught here.
 *
 * @module test/middlewares/video-body-limit
 */

import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { bodyLimitMiddleware } from '../../src/middlewares/body-limit';

const MB = 1024 * 1024;

/** An MP4-shaped body (`ftyp` box at offset 4) of an exact byte length. */
const mp4Body = (bytes: number): Uint8Array<ArrayBuffer> => {
    const data = new Uint8Array(new ArrayBuffer(bytes));
    data.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 0);
    return data;
};

const buildApp = (): Hono => {
    const app = new Hono();
    app.use('*', bodyLimitMiddleware());
    app.post('*', async (c) => {
        const body = await c.req.arrayBuffer();
        return c.json({ success: true, bytes: body.byteLength }, 200);
    });
    return app;
};

const post = async (path: string, bytes: number): Promise<Response> =>
    buildApp().request(`http://localhost${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: mp4Body(bytes)
    });

const VIDEO_PATHS = [
    ['venue', '/api/v1/protected/venues/00000000-0000-4000-8000-000000000001/videos/uploads'],
    [
        'experience',
        '/api/v1/protected/experiences/00000000-0000-4000-8000-000000000002/videos/uploads'
    ]
] as const;

describe('video body limit per vertical (HOS-3066)', () => {
    it.each(
        VIDEO_PATHS
    )('%s: an MP4 of 20 MiB (above the global cap, below the video cap) reaches the route', async (_vertical, path) => {
        const res = await post(path, 20 * MB);

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: true, bytes: 20 * MB });
    });

    it.each(
        VIDEO_PATHS
    )('%s: an MP4 of 60 MiB is refused with the video size error', async (_vertical, path) => {
        const res = await post(path, 60 * MB);

        expect(res.status).toBe(413);
        const json = (await res.json()) as { error: { code: string; reason?: string } };
        expect(json.error.code).toBe('PAYLOAD_TOO_LARGE');
        expect(json.error.reason).toBe('FILE_TOO_LARGE');
    });

    it('a non-upload path keeps the 10 MiB global cap', async () => {
        const res = await post('/api/v1/protected/venues', 20 * MB);

        expect(res.status).toBe(413);
        const json = (await res.json()) as { error: { code: string } };
        expect(json.error.code).toBe('REQUEST_TOO_LARGE');
    });
});
