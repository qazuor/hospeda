/**
 * What a person searches for does not reach the panel's log or its errors
 * (HOS-4222, AC-F6-4.7).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { log } = vi.hoisted(() => ({
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() }
}));
vi.mock('../../../src/utils/logger', () => ({ adminLogger: log }));

import { fetchApi } from '../../../src/lib/api/client';
import { ApiError } from '../../../src/lib/errors';

const EMAIL = 'ana.perez@example.com';
const PATH = `/api/v1/admin/users?page=1&search=${encodeURIComponent(EMAIL)}`;

/** Everything the panel logged, as one text. */
const logged = () => JSON.stringify(Object.values(log).flatMap((method) => method.mock.calls));

describe('fetchApi hides the searched text (HOS-4222)', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        for (const method of Object.values(log)) method.mockClear();
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_API_URL', 'http://api.test');
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('still sends the search to the API, and logs it hidden when it works', async () => {
        fetchMock.mockResolvedValueOnce(new Response('{"items":[]}', { status: 200 }));

        await fetchApi({ path: PATH });

        expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://api.test${PATH}`);
        expect(logged()).toContain('page=1&search=[oculto]');
        expect(logged()).not.toContain('ana.perez');
    });

    it('hides it in the warning of an empty answer', async () => {
        fetchMock.mockResolvedValueOnce(new Response('', { status: 200 }));

        await fetchApi({ path: PATH });

        expect(log.warn).toHaveBeenCalledTimes(1);
        expect(logged()).not.toContain('ana.perez');
    });

    it.each([400, 500])('hides it in the error of a %i', async (status) => {
        fetchMock.mockResolvedValueOnce(
            new Response('{"error":{"message":"x","code":"VALIDATION_ERROR"}}', { status })
        );

        const error = await fetchApi({ path: PATH }).catch((reason: unknown) => reason);

        if (!(error instanceof ApiError)) throw new Error('an ApiError was expected');
        expect(error.url).toBe('http://api.test/api/v1/admin/users?page=1&search=[oculto]');
        expect(JSON.stringify(error)).not.toContain('ana.perez');
        expect(logged()).not.toContain('ana.perez');
    });
});
