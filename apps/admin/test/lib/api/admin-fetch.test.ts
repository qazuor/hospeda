/**
 * Unit tests for `adminFetch` (HOS-2766 T-054).
 *
 * Every admin call to the API must carry the admin session cookie
 * (`credentials: 'include'`) and the `x-hospeda-surface: admin` header, so the
 * API resolves the ADMIN session even on `/api/v1/protected/*` routes.
 */

import { ADMIN_AUTH_BASE_PATH, AUTH_SURFACE_HEADER } from '@repo/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminFetch } from '../../../src/lib/api/admin-fetch';

const URL_UNDER_TEST = 'http://localhost:3001/api/v1/protected/whats-new';

describe('adminFetch', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const lastInit = (): RequestInit => {
        const call = fetchMock.mock.calls.at(-1);
        return (call?.[1] ?? {}) as RequestInit;
    };

    it('sends credentials include and the admin surface header', async () => {
        // Arrange / Act
        await adminFetch({ url: URL_UNDER_TEST });

        // Assert
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0]?.[0]).toBe(URL_UNDER_TEST);
        const init = lastInit();
        expect(init.credentials).toBe('include');
        expect(new Headers(init.headers).get(AUTH_SURFACE_HEADER)).toBe('admin');
    });

    it('preserves the caller headers given as a plain object, keeping their spelling', async () => {
        // Arrange / Act
        await adminFetch({
            url: URL_UNDER_TEST,
            init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
        });

        // Assert
        const init = lastInit();
        expect(init.method).toBe('POST');
        expect(init.body).toBe('{}');
        expect(init.headers).toEqual({
            'Content-Type': 'application/json',
            [AUTH_SURFACE_HEADER]: 'admin'
        });
    });

    it('preserves the caller headers given as a Headers instance', async () => {
        // Arrange
        const headers = new Headers({ cookie: 'a=b', 'X-Internal-Request': 'secret' });

        // Act
        await adminFetch({ url: URL_UNDER_TEST, init: { headers } });

        // Assert
        const sent = new Headers(lastInit().headers);
        expect(sent.get('cookie')).toBe('a=b');
        expect(sent.get('x-internal-request')).toBe('secret');
        expect(sent.get(AUTH_SURFACE_HEADER)).toBe('admin');
    });

    it('never lets a caller downgrade the surface to web, whatever the spelling', async () => {
        // Arrange / Act
        await adminFetch({
            url: URL_UNDER_TEST,
            init: { headers: { 'X-Hospeda-Surface': 'web' } }
        });

        // Assert
        const sent = new Headers(lastInit().headers);
        expect(sent.get(AUTH_SURFACE_HEADER)).toBe('admin');
    });

    it('overrides a caller credentials value with include', async () => {
        // Arrange / Act
        await adminFetch({ url: URL_UNDER_TEST, init: { credentials: 'omit' } });

        // Assert
        expect(lastInit().credentials).toBe('include');
    });

    it('passes the abort signal and returns the raw Response (streaming stays possible)', async () => {
        // Arrange
        const controller = new AbortController();
        const response = new Response('data: x\n\n', { status: 200 });
        fetchMock.mockResolvedValueOnce(response);

        // Act
        const result = await adminFetch({
            url: `http://localhost:3001${ADMIN_AUTH_BASE_PATH}/get-session`,
            init: { signal: controller.signal }
        });

        // Assert
        expect(result).toBe(response);
        expect(lastInit().signal).toBe(controller.signal);
    });
});
