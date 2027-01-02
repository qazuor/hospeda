import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    deleteAccommodationVideo,
    getAccommodationVideo,
    uploadAccommodationVideo
} from '@/lib/media/accommodation-video-api';

vi.mock('@/lib/env', () => ({ getApiUrl: () => 'https://api.test' }));

class FakeXhr {
    static last: FakeXhr;
    status = 0;
    responseText = '';
    withCredentials = false;
    timeout = 0;
    method = '';
    url = '';
    upload = {
        addEventListener: vi.fn((_e: string, cb: (e: unknown) => void) => {
            this.onProgress = cb;
        })
    };
    onProgress: (e: unknown) => void = () => undefined;
    listeners: Record<string, () => void> = {};
    constructor() {
        FakeXhr.last = this;
    }
    open(method: string, url: string) {
        this.method = method;
        this.url = url;
    }
    addEventListener(name: string, cb: () => void) {
        this.listeners[name] = cb;
    }
    send() {}
}

beforeEach(() => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
});

describe('accommodation video api client (HOS-2033)', () => {
    it('reports progress and resolves with the stored video', async () => {
        const progress = vi.fn();
        const promise = uploadAccommodationVideo({
            file: new File(['x'], 'a.mp4', { type: 'video/mp4' }),
            accommodationId: 'a1',
            onProgress: progress
        });
        const xhr = FakeXhr.last;
        xhr.onProgress({ lengthComputable: true, loaded: 25, total: 100 });
        xhr.status = 200;
        xhr.responseText = JSON.stringify({ data: { video: { id: 'v1' } } });
        xhr.listeners.load?.();

        expect(await promise).toEqual({ ok: true, data: { id: 'v1' } });
        expect(progress).toHaveBeenCalledWith(25);
        expect(xhr.method).toBe('POST');
        expect(xhr.url).toBe('https://api.test/api/v1/protected/accommodations/a1/videos/uploads');
        expect(xhr.withCredentials).toBe(true);
    });

    it('surfaces the typed refusal reason of the server', async () => {
        const promise = uploadAccommodationVideo({
            file: new File(['x'], 'a.mp4', { type: 'video/mp4' }),
            accommodationId: 'a1'
        });
        FakeXhr.last.status = 422;
        FakeXhr.last.responseText = JSON.stringify({
            error: { code: 'INVALID_VIDEO', reason: 'DURATION_TOO_LONG' }
        });
        FakeXhr.last.listeners.load?.();
        expect(await promise).toEqual({ ok: false, status: 422, reason: 'DURATION_TOO_LONG' });
    });

    it('maps transport failures to NETWORK and TIMEOUT', async () => {
        const net = uploadAccommodationVideo({
            file: new File(['x'], 'a.mp4'),
            accommodationId: 'a1'
        });
        FakeXhr.last.listeners.error?.();
        expect(await net).toMatchObject({ ok: false, reason: 'NETWORK' });
        const slow = uploadAccommodationVideo({
            file: new File(['x'], 'a.mp4'),
            accommodationId: 'a1'
        });
        FakeXhr.last.listeners.timeout?.();
        expect(await slow).toMatchObject({ ok: false, reason: 'TIMEOUT' });
    });

    it('reads and deletes with credentials', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ data: { video: null } }), { status: 200 })
            )
            .mockResolvedValueOnce(new Response('{}', { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        expect(await getAccommodationVideo({ accommodationId: 'a1' })).toEqual({
            ok: true,
            data: { video: null, publiclyVisible: true }
        });
        expect(await deleteAccommodationVideo({ accommodationId: 'a1', assetId: 'v1' })).toEqual({
            ok: true,
            data: true
        });
        expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
            method: 'DELETE',
            credentials: 'include'
        });
    });
});
