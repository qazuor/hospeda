/**
 * Unit tests for `fetchApi` (HOS-2766 T-055).
 *
 * `fetchApi` is the transport behind almost every admin query. It must reach
 * the API through `adminFetch`, so `/api/v1/protected/*` calls resolve the
 * ADMIN session (surface header) instead of the web one.
 */

import { AUTH_SURFACE_HEADER } from '@repo/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '../../../src/lib/api/client';
import { ApiError } from '../../../src/lib/errors';

describe('fetchApi', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_API_URL', 'http://api.test/');
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('sends the admin surface header and the admin cookie on a protected route', async () => {
        // Arrange
        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: 1 }), { status: 200 }));

        // Act
        const result = await fetchApi<{ ok: number }>({ path: '/api/v1/protected/whats-new' });

        // Assert
        expect(result).toEqual({ data: { ok: 1 }, status: 200 });
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('http://api.test/api/v1/protected/whats-new');
        expect(init.credentials).toBe('include');
        expect(new Headers(init.headers).get(AUTH_SURFACE_HEADER)).toBe('admin');
    });

    it('never sends the x-actor-id or x-user-id impersonation headers (SEC-20)', async () => {
        // Arrange
        vi.stubEnv('VITE_DEBUG_ACTOR_ID', 'user-123');
        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: 1 }), { status: 200 }));

        // Act
        await fetchApi({ path: '/api/v1/admin/users' });

        // Assert
        const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        const headers = new Headers(init.headers);
        expect(headers.get('x-actor-id')).toBeNull();
        expect(headers.get('x-user-id')).toBeNull();
    });

    it('keeps the JSON body, method and caller headers', async () => {
        // Arrange
        fetchMock.mockResolvedValueOnce(new Response('{"id":"x"}', { status: 201 }));

        // Act
        await fetchApi({
            path: 'api/v1/admin/users',
            method: 'POST',
            headers: { 'X-Trace': 't-1' },
            body: { name: 'Lola' }
        });

        // Assert
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('http://api.test/api/v1/admin/users');
        expect(init.method).toBe('POST');
        expect(init.body).toBe('{"name":"Lola"}');
        const headers = new Headers(init.headers);
        expect(headers.get('content-type')).toBe('application/json');
        expect(headers.get('x-trace')).toBe('t-1');
        expect(headers.get(AUTH_SURFACE_HEADER)).toBe('admin');
    });

    it('still maps a non-ok response to ApiError', async () => {
        // Arrange
        fetchMock.mockResolvedValueOnce(
            new Response(JSON.stringify({ error: { message: 'nope', code: 'UNAUTHORIZED' } }), {
                status: 401
            })
        );

        // Act / Assert
        await expect(fetchApi({ path: '/api/v1/admin/users' })).rejects.toBeInstanceOf(ApiError);
    });
});
