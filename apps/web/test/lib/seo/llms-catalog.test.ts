/**
 * @file llms-catalog.test.ts
 * @description The llms catalog (HOS-3085): what counts as publicly listed,
 * which slugs may be written into a URL, and that a dead or stalled API fails
 * the whole read fast instead of hanging the request.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPubliclyListed, isSafeSlug, loadLlmsCatalog } from '../../../src/lib/seo/llms-catalog';
import { renderLlmsFull, renderLlmsIndex } from '../../../src/lib/seo/llms-markdown';
import { LLMS_PAYLOADS, stubLlmsFetch } from '../../fixtures/llms-api-payloads';

const API = 'https://api.hospeda.test';

/** A fetch that never answers; it only settles when its signal aborts. */
function hangingFetch() {
    return vi.fn(
        (_input: string | URL | Request, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            })
    );
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('loadLlmsCatalog — fail fast', () => {
    it('rejects as unreachable once the whole-read deadline passes on a stalled API', async () => {
        // Arrange
        vi.stubGlobal('fetch', hangingFetch());
        const started = performance.now();

        // Act
        const read = loadLlmsCatalog({ apiUrl: API, scope: 'full', deadlineMs: 50 });

        // Assert
        await expect(read).rejects.toMatchObject({ failure: 'unreachable' });
        expect(performance.now() - started).toBeLessThan(2_000);
    });

    it('cancels the sibling reads as soon as one collection fails', async () => {
        // Arrange: posts answer 500 at once, every other list hangs.
        const hanging = hangingFetch();
        const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit) =>
            new URL(String(input)).pathname === '/api/v1/public/posts'
                ? Promise.resolve(new Response('x', { status: 500 }))
                : hanging(input, init)
        );
        vi.stubGlobal('fetch', fetchMock);

        // Act: the default 10s deadline would time the test out if the
        // siblings were not cancelled.
        const read = loadLlmsCatalog({ apiUrl: API, scope: 'index' });

        // Assert
        await expect(read).rejects.toMatchObject({ failure: 'http-error' });
        const signals = fetchMock.mock.calls.map(([, init]) => init?.signal);
        expect(signals.length).toBeGreaterThan(1);
        for (const signal of signals) expect(signal?.aborted).toBe(true);
    });

    it('reads the fixture catalog well inside the deadline', async () => {
        stubLlmsFetch();

        const catalog = await loadLlmsCatalog({ apiUrl: API, scope: 'full', deadlineMs: 2_000 });

        expect(catalog.destinations.length).toBeGreaterThan(0);
    });
});

describe('isPubliclyListed', () => {
    it.each([
        [{}, true],
        [{ publicationStatus: 'PUBLISHED' }, true],
        [{ publicationStatus: 'DRAFT' }, false],
        [{ publicationStatus: 'UNPUBLISHED_BY_BILLING' }, false],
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

describe('destination URLs (HOS-3161)', () => {
    it('writes the flat /destinos/<slug>/ URL even when the row carries a hierarchical path', async () => {
        // Arrange: every destination row carries its materialized path.
        const destinations = (LLMS_PAYLOADS['/api/v1/public/destinations'] ?? []).map((row) => ({
            ...row,
            path: `/argentina/litoral/entre-rios/departamento-x/${String(row.slug)}`
        }));
        stubLlmsFetch({
            payloads: { ...LLMS_PAYLOADS, '/api/v1/public/destinations': destinations }
        });

        // Act
        const catalog = await loadLlmsCatalog({ apiUrl: API, scope: 'full', deadlineMs: 2_000 });
        const site = 'https://hospeda.test';
        const bodies = [
            renderLlmsIndex({ catalog, siteUrl: site, now: new Date('2026-12-16T12:00:00Z') }),
            renderLlmsFull({ catalog, siteUrl: site })
        ];

        // Assert
        for (const body of bodies) {
            expect(body).toContain(`${site}/es/destinos/colon/`);
            expect(body).not.toContain('/destinos/argentina/');
            expect(body).not.toContain('departamento-x');
        }
    });
});
