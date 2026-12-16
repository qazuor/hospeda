/**
 * @file llms-fetch.test.ts
 * @description Unit tests for the fail-closed llms list reader (HOS-3085):
 * paging by `pagination.totalPages`, and the Zod contract checks (envelope,
 * pagination, rows) that turn into 503s.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { fetchAllPublicRows, LlmsCatalogUnavailableError } from '../../../src/lib/seo/llms-fetch';

const API = 'https://api.hospeda.test';
const PATH = '/api/v1/public/posts';

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' }
    });
}

const RowSchema = z.object({ slug: z.string().min(1) });

function itemsOf(count: number, offset = 0): Record<string, unknown>[] {
    return Array.from({ length: count }, (_, i) => ({ slug: `s-${offset + i}` }));
}

/** A page in the real envelope, with `calculatePagination`'s block. */
function page({
    items,
    page: pageNumber,
    total
}: {
    readonly items: readonly unknown[];
    readonly page: number;
    readonly total: number;
}): Response {
    return jsonResponse({
        success: true,
        data: {
            items,
            pagination: {
                page: pageNumber,
                pageSize: 100,
                total,
                totalPages: Math.ceil(total / 100)
            }
        }
    });
}

function read() {
    return fetchAllPublicRows({ apiUrl: API, path: PATH, rowSchema: RowSchema });
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('fetchAllPublicRows', () => {
    it('reads exactly pagination.totalPages pages', async () => {
        // Arrange
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(page({ items: itemsOf(100), page: 1, total: 103 }))
            .mockResolvedValueOnce(page({ items: itemsOf(3, 100), page: 2, total: 103 }));
        vi.stubGlobal('fetch', fetchMock);

        // Act
        const rows = await read();

        // Assert
        expect(rows).toHaveLength(103);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(String(fetchMock.mock.calls[1]?.[0])).toContain('page=2');
        expect(String(fetchMock.mock.calls[1]?.[0])).toContain('pageSize=100');
    });

    it('accepts an empty list', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => page({ items: [], page: 1, total: 0 }))
        );

        await expect(read()).resolves.toEqual([]);
    });

    it.each([
        ['an HTTP error', () => new Response('x', { status: 500 }), 'http-error'],
        ['success: false', () => jsonResponse({ success: false }), 'bad-payload'],
        ['no items array', () => jsonResponse({ success: true, data: {} }), 'bad-payload'],
        [
            'no pagination block',
            () => jsonResponse({ success: true, data: { items: itemsOf(1) } }),
            'bad-payload'
        ],
        [
            'a row that breaks the contract',
            () => page({ items: [{ slug: 7 }], page: 1, total: 1 }),
            'bad-payload'
        ],
        [
            'a pagination block for another page',
            () => page({ items: itemsOf(1), page: 3, total: 1 }),
            'bad-payload'
        ],
        [
            'fewer rows than pagination.total',
            () => page({ items: itemsOf(2), page: 1, total: 5 }),
            'bad-payload'
        ],
        ['a non-JSON body', () => new Response('<html>', { status: 200 }), 'bad-payload']
    ])('rejects on %s', async (_label, respond, failure) => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => respond())
        );

        const reading = read();

        await expect(reading).rejects.toBeInstanceOf(LlmsCatalogUnavailableError);
        await expect(reading).rejects.toMatchObject({ failure, path: PATH });
    });

    it('rejects a malformed row in a MIDDLE page, never returning the pages before it', async () => {
        const middle = itemsOf(100, 100);
        middle[40] = { slug: null };
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(page({ items: itemsOf(100), page: 1, total: 250 }))
                .mockResolvedValueOnce(page({ items: middle, page: 2, total: 250 }))
                .mockResolvedValueOnce(page({ items: itemsOf(50, 200), page: 3, total: 250 }))
        );

        await expect(read()).rejects.toMatchObject({ failure: 'bad-payload' });
    });

    it.each([
        ['totalPages 0 for 100 rows', { total: 100, totalPages: 0 }],
        ['totalPages 2 for 100 rows', { total: 100, totalPages: 2 }]
    ])('rejects pagination that contradicts itself (%s)', async (_label, meta) => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () =>
                jsonResponse({
                    success: true,
                    data: { items: itemsOf(100), pagination: { page: 1, pageSize: 100, ...meta } }
                })
            )
        );

        await expect(read()).rejects.toMatchObject({ failure: 'bad-payload' });
    });

    it('rejects a total / totalPages that changes between pages of one read', async () => {
        // Page 1 says 101 rows over 2 pages; page 2 says 100 over 1 and still
        // answers a row — the reviewer's repeated-row case.
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(page({ items: itemsOf(100), page: 1, total: 101 }))
                .mockResolvedValueOnce(page({ items: itemsOf(1, 99), page: 2, total: 100 }))
        );

        await expect(read()).rejects.toMatchObject({ failure: 'bad-payload' });
    });

    it('rejects a short non-final page (the catalog changed mid-read)', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(page({ items: itemsOf(99), page: 1, total: 150 }))
                .mockResolvedValueOnce(page({ items: itemsOf(50, 100), page: 2, total: 150 }))
        );

        await expect(read()).rejects.toMatchObject({ failure: 'bad-payload' });
    });

    it('rejects when a LATER page fails', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(page({ items: itemsOf(100), page: 1, total: 150 }))
                .mockResolvedValueOnce(new Response('x', { status: 502 }))
        );

        await expect(read()).rejects.toMatchObject({ failure: 'http-error' });
    });

    it('rejects more pages than the hard limit', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => page({ items: itemsOf(100), page: 1, total: 100_000 }))
        );

        await expect(read()).rejects.toMatchObject({ failure: 'too-many-pages' });
    });

    it('rejects when the network fails', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new TypeError('fetch failed');
            })
        );

        await expect(read()).rejects.toMatchObject({ failure: 'unreachable' });
    });
});
