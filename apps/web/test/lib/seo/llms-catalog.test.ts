/**
 * @file llms-catalog.test.ts
 * @description Unit tests for the fail-closed llms catalog reader (HOS-3085):
 * paging, the envelope checks that turn into 503s, and `isPubliclyListed`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    fetchAllPublicItems,
    isPubliclyListed,
    isSafeSlug,
    LlmsCatalogUnavailableError
} from '../../../src/lib/seo/llms-catalog';

const API = 'https://api.hospeda.test';
const PATH = '/api/v1/public/posts';

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' }
    });
}

function itemsOf(count: number, offset = 0): readonly Record<string, unknown>[] {
    return Array.from({ length: count }, (_, i) => ({ slug: `s-${offset + i}` }));
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('fetchAllPublicItems', () => {
    it('reads every page until a short page arrives', async () => {
        // Arrange
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(jsonResponse({ success: true, data: { items: itemsOf(100) } }))
            .mockResolvedValueOnce(
                jsonResponse({ success: true, data: { items: itemsOf(3, 100) } })
            );
        vi.stubGlobal('fetch', fetchMock);

        // Act
        const items = await fetchAllPublicItems({ apiUrl: API, path: PATH });

        // Assert
        expect(items).toHaveLength(103);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(String(fetchMock.mock.calls[1]?.[0])).toContain('page=2');
        expect(String(fetchMock.mock.calls[1]?.[0])).toContain('pageSize=100');
    });

    it.each([
        ['an HTTP error', () => new Response('x', { status: 500 }), 'http-error'],
        ['success: false', () => jsonResponse({ success: false }), 'bad-payload'],
        ['no items array', () => jsonResponse({ success: true, data: {} }), 'bad-payload'],
        ['a non-JSON body', () => new Response('<html>', { status: 200 }), 'bad-payload']
    ])('rejects on %s', async (_label, respond, failure) => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => respond())
        );

        const read = fetchAllPublicItems({ apiUrl: API, path: PATH });

        await expect(read).rejects.toBeInstanceOf(LlmsCatalogUnavailableError);
        await expect(read).rejects.toMatchObject({ failure, path: PATH });
    });

    it('rejects when a LATER page fails, never returning the first page alone', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResponse({ success: true, data: { items: itemsOf(100) } })
                )
                .mockResolvedValueOnce(new Response('x', { status: 502 }))
        );

        await expect(fetchAllPublicItems({ apiUrl: API, path: PATH })).rejects.toMatchObject({
            failure: 'http-error'
        });
    });

    it('rejects when the network fails', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new TypeError('fetch failed');
            })
        );

        await expect(fetchAllPublicItems({ apiUrl: API, path: PATH })).rejects.toMatchObject({
            failure: 'unreachable'
        });
    });
});

describe('isPubliclyListed', () => {
    it.each([
        [{}, true],
        [{ visibility: 'PUBLIC', lifecycleState: 'ACTIVE' }, true],
        [{ visibility: 'PRIVATE' }, false],
        [{ visibility: 'RESTRICTED' }, false],
        [{ lifecycleState: 'DRAFT' }, false],
        [{ lifecycleState: 'ARCHIVED' }, false]
    ])('%j → %s', (item, expected) => {
        expect(isPubliclyListed(item)).toBe(expected);
    });
});

describe('isSafeSlug', () => {
    it.each([
        ['colon', true],
        ['casa-de-campo-2', true],
        ['../admin', false],
        ['a/b', false],
        ['con espacio', false],
        ['Mayus', false],
        ['x)](https://evil.example', false],
        ['', false]
    ])('%j → %s', (slug, expected) => {
        expect(isSafeSlug(slug)).toBe(expected);
    });
});
