/**
 * HOS-3080 — the 301 a public detail page answers for a retired slug.
 *
 * The resolver endpoint is replaced; everything after it (URL building, the
 * cache decision, the response) is the real code the six detail pages call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const resolveMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/endpoints-slug-redirects', () => ({
    slugRedirectsApi: { resolve: resolveMock }
}));

// A configured site URL with a path and trailing slash: the Location must
// still be origin + canonical path.
vi.mock('@/lib/env', () => ({ getSiteUrl: () => 'https://hospeda.com.ar/' }));

const SITE = 'https://hospeda.com.ar';

import type { NotifiableEntityType } from '@/lib/seo/entity-public-urls';
import {
    buildDestinationFlatRedirect,
    resolveHierarchicalDestinationRedirect,
    resolveRetiredSlugRedirect,
    respondToMissingDetail
} from '@/lib/seo/slug-redirect';

const ENTITY_ID = '11111111-1111-4111-8111-111111111111';

function makeLocals(): App.Locals {
    return { cacheTags: new Set<string>() } as unknown as App.Locals;
}

function found(currentSlug: string) {
    return { ok: true as const, data: { currentSlug, entityId: ENTITY_ID } };
}

const notFound = { ok: false as const, error: { status: 404, message: 'Not found' } };

beforeEach(() => {
    resolveMock.mockReset();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('resolveRetiredSlugRedirect', () => {
    const cases: ReadonlyArray<readonly [NotifiableEntityType, string]> = [
        ['accommodation', 'alojamientos'],
        ['destination', 'destinos'],
        ['event', 'eventos'],
        ['post', 'publicaciones'],
        ['venue', 'comer-y-salir'],
        ['experience', 'experiencias']
    ];
    const locales = ['es', 'en', 'pt'] as const;

    for (const [entityType, segment] of cases) {
        for (const locale of locales) {
            it(`answers 301 to /${locale}/${segment}/<current>/ for a retired ${entityType} slug`, async () => {
                // Arrange
                resolveMock.mockResolvedValue(found('nuevo-slug'));
                const headers = new Headers();

                // Act
                const response = await resolveRetiredSlugRedirect({
                    entityType,
                    slug: 'viejo-slug',
                    locale,
                    locals: makeLocals(),
                    headers,
                    search: ''
                });

                // Assert
                expect(response?.status).toBe(301);
                expect(response?.headers.get('Location')).toBe(
                    `${SITE}/${locale}/${segment}/nuevo-slug/`
                );
                expect(resolveMock).toHaveBeenCalledWith({ entityType, slug: 'viejo-slug' });
            });
        }
    }

    it('returns null when the resolver has no redirect, so the page keeps its 404', async () => {
        // Arrange
        resolveMock.mockResolvedValue(notFound);

        // Act
        const response = await resolveRetiredSlugRedirect({
            entityType: 'post',
            slug: 'nunca-existio',
            locale: 'es',
            locals: makeLocals(),
            headers: new Headers(),
            search: ''
        });

        // Assert
        expect(response).toBeNull();
    });

    it('returns null when the API call throws', async () => {
        // Arrange
        resolveMock.mockRejectedValue(new Error('network down'));

        // Act
        const response = await resolveRetiredSlugRedirect({
            entityType: 'event',
            slug: 'viejo',
            locale: 'en',
            locals: makeLocals(),
            headers: new Headers(),
            search: ''
        });

        // Assert
        expect(response).toBeNull();
    });

    it.each([
        ['an unexpected payload', { ok: true, data: { slug: 'x' } }],
        ['a redirect onto the same slug', found('viejo')]
    ])('returns null on %s', async (_label, answer) => {
        // Arrange
        resolveMock.mockResolvedValue(answer);

        // Act
        const response = await resolveRetiredSlugRedirect({
            entityType: 'venue',
            slug: 'viejo',
            locale: 'pt',
            locals: makeLocals(),
            headers: new Headers(),
            search: ''
        });

        // Assert
        expect(response).toBeNull();
    });

    it('keeps the query string and never shares a redirect that carries one', async () => {
        // Arrange
        resolveMock.mockResolvedValue(found('nuevo'));
        const locals = makeLocals();

        // Act
        const response = await resolveRetiredSlugRedirect({
            entityType: 'accommodation',
            slug: 'viejo',
            locale: 'es',
            locals,
            headers: new Headers(),
            search: '?utm_source=newsletter'
        });

        // Assert
        expect(response?.headers.get('Location')).toBe(
            `${SITE}/es/alojamientos/nuevo/?utm_source=newsletter`
        );
        expect(response?.headers.get('Cache-Control')).toBe('private, no-cache');
        expect(locals.cacheTags.size).toBe(0);
    });

    it('tags a shareable redirect with the retired slug and the target id', async () => {
        // Arrange
        resolveMock.mockResolvedValue(found('nuevo'));
        const locals = makeLocals();

        // Act
        const response = await resolveRetiredSlugRedirect({
            entityType: 'accommodation',
            slug: 'viejo',
            locale: 'es',
            locals,
            headers: new Headers(),
            search: ''
        });

        // Assert
        const tags = [...locals.cacheTags].join(' ');
        expect(response?.headers.get('Cache-Control')).toMatch(/^public, s-maxage=/);
        expect(tags).toContain('accom-viejo');
        expect(tags).toContain(`accom-${ENTITY_ID}`);
        expect(tags).not.toContain('accom-nuevo');
    });

    it('copies the headers already written for the page onto the redirect', async () => {
        // Arrange
        resolveMock.mockResolvedValue(found('nuevo'));
        const headers = new Headers({ 'X-Robots-Tag': 'all' });

        // Act
        const response = await resolveRetiredSlugRedirect({
            entityType: 'experience',
            slug: 'viejo',
            locale: 'es',
            locals: makeLocals(),
            headers,
            search: ''
        });

        // Assert
        expect(response?.headers.get('X-Robots-Tag')).toBe('all');
    });
});

describe('buildDestinationFlatRedirect (HOS-3154 hierarchical path → flat)', () => {
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('answers 301 to /%s/destinos/<slug>/ preserving the locale', (locale) => {
        const response = buildDestinationFlatRedirect({
            slug: 'colon',
            entityId: ENTITY_ID,
            locale,
            locals: makeLocals(),
            headers: new Headers(),
            search: ''
        });

        expect(response.status).toBe(301);
        expect(response.headers.get('Location')).toBe(`${SITE}/${locale}/destinos/colon/`);
    });

    it('tags the redirect with the destination slug and id', () => {
        const locals = makeLocals();
        const response = buildDestinationFlatRedirect({
            slug: 'colon',
            entityId: ENTITY_ID,
            locale: 'es',
            locals,
            headers: new Headers(),
            search: ''
        });

        const tags = [...locals.cacheTags].join(' ');
        expect(response.headers.get('Cache-Control')).toMatch(/^public, s-maxage=/);
        expect(tags).toContain('dest-colon');
        expect(tags).toContain(`dest-${ENTITY_ID}`);
    });

    it('keeps a query string and never shares such a redirect', () => {
        const locals = makeLocals();
        const response = buildDestinationFlatRedirect({
            slug: 'colon',
            entityId: ENTITY_ID,
            locale: 'es',
            locals,
            headers: new Headers(),
            search: '?utm_source=legacy'
        });

        expect(response.headers.get('Location')).toBe(
            `${SITE}/es/destinos/colon/?utm_source=legacy`
        );
        expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
        expect(locals.cacheTags.size).toBe(0);
    });
});

describe('resolveHierarchicalDestinationRedirect (HOS-3154 old hierarchical URL)', () => {
    const OLD = ['argentina', 'litoral', 'entre-rios', 'departamento-uruguay', 'colon'];
    const live = (slug: string) => ({ ok: true, data: { id: ENTITY_ID, slug } });
    const resolve = (
        overrides: Partial<Parameters<typeof resolveHierarchicalDestinationRedirect>[0]> = {}
    ) =>
        resolveHierarchicalDestinationRedirect({
            status: 404,
            segments: OLD,
            fetchBySlug: vi.fn(async () => live('colon')),
            locale: 'es',
            locals: makeLocals(),
            headers: new Headers(),
            search: '',
            ...overrides
        });

    it('answers 301 to the flat URL of the destination the last segment names', async () => {
        const fetchBySlug = vi.fn(async () => live('colon'));

        const response = await resolve({ fetchBySlug, locale: 'pt' });

        expect(fetchBySlug).toHaveBeenCalledWith({ slug: 'colon' });
        expect(response?.status).toBe(301);
        expect(response?.headers.get('Location')).toBe(`${SITE}/pt/destinos/colon/`);
    });

    it('points to the slug the API returned, never the raw segment', async () => {
        const response = await resolve({ fetchBySlug: vi.fn(async () => live('colon-real')) });

        expect(response?.headers.get('Location')).toBe(`${SITE}/es/destinos/colon-real/`);
    });

    it('is null (the page keeps its 404) when no destination has that slug', async () => {
        expect(await resolve({ fetchBySlug: vi.fn(async () => notFound) })).toBeNull();
    });

    it('is null when the slug read fails, throws, or returns no id/slug', async () => {
        expect(await resolve({ fetchBySlug: vi.fn(async () => ({ ok: false })) })).toBeNull();
        expect(
            await resolve({ fetchBySlug: vi.fn(async () => Promise.reject(new Error('down'))) })
        ).toBeNull();
        expect(
            await resolve({ fetchBySlug: vi.fn(async () => ({ ok: true, data: null })) })
        ).toBeNull();
        expect(
            await resolve({
                fetchBySlug: vi.fn(async () => ({ ok: true, data: { slug: 'colon' } }))
            })
        ).toBeNull();
        expect(
            await resolve({
                fetchBySlug: vi.fn(async () => ({
                    ok: true,
                    data: { id: ENTITY_ID, slug: '//evil.example' }
                }))
            })
        ).toBeNull();
    });

    it.each([
        410, 500, 503
    ])('never turns a %s of the path read into a redirect, and makes no lookup', async (status) => {
        const fetchBySlug = vi.fn(async () => live('colon'));

        expect(await resolve({ status, fetchBySlug })).toBeNull();
        expect(fetchBySlug).not.toHaveBeenCalled();
    });

    it('leaves a single segment to the retired-slug resolver', async () => {
        const fetchBySlug = vi.fn(async () => live('colon'));

        expect(await resolve({ segments: ['colon'], fetchBySlug })).toBeNull();
        expect(fetchBySlug).not.toHaveBeenCalled();
    });

    it.each([
        'Colon',
        'colon?x=1',
        '..',
        'a%2Fb',
        'colon.md'
    ])('makes no lookup for a last segment without a slug shape (%s)', async (segment) => {
        const fetchBySlug = vi.fn(async () => live('colon'));

        expect(await resolve({ segments: ['argentina', segment], fetchBySlug })).toBeNull();
        expect(fetchBySlug).not.toHaveBeenCalled();
    });

    it('keeps the query string on a private (never shared) redirect', async () => {
        const locals = makeLocals();

        const response = await resolve({ locals, search: '?utm_source=old' });

        expect(response?.headers.get('Location')).toBe(`${SITE}/es/destinos/colon/?utm_source=old`);
        expect(response?.headers.get('Cache-Control')).toBe('private, no-cache');
    });
});

describe('respondToMissingDetail — the not-found branch of the six detail pages', () => {
    const base = {
        entityType: 'event' as const,
        locale: 'en' as const,
        search: ''
    };

    it('answers the resolver 301 for a 404 on a retired slug', async () => {
        // Arrange
        resolveMock.mockResolvedValue(found('nuevo'));

        // Act
        const response = await respondToMissingDetail({
            ...base,
            status: 404,
            slug: 'viejo',
            locals: makeLocals(),
            headers: new Headers()
        });

        // Assert
        expect(response.status).toBe(301);
        expect(response.headers.get('Location')).toBe(`${SITE}/en/eventos/nuevo/`);
        expect(resolveMock).toHaveBeenCalledWith({ entityType: 'event', slug: 'viejo' });
    });

    it('answers 404 when the resolver has no redirect', async () => {
        // Arrange
        resolveMock.mockResolvedValue(notFound);

        // Act
        const response = await respondToMissingDetail({
            ...base,
            status: 404,
            slug: 'nunca',
            locals: makeLocals(),
            headers: new Headers()
        });

        // Assert
        expect(response.status).toBe(404);
        expect(response.headers.get('Location')).toBeNull();
    });

    it.each([
        ['a 410 (soft-deleted stays gone)', 410, 'viejo', 410],
        ['a 5xx (not a missing slug)', 503, 'viejo', 404],
        ['a 404 with no single slug (hierarchical destination)', 404, undefined, 404]
    ])('never asks the resolver on %s', async (_label, status, slug, expected) => {
        // Act
        const response = await respondToMissingDetail({
            ...base,
            status,
            slug,
            locals: makeLocals(),
            headers: new Headers()
        });

        // Assert
        expect(response.status).toBe(expected);
        expect(resolveMock).not.toHaveBeenCalled();
    });
});
