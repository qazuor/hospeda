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
import { resolveRetiredSlugRedirect, respondToMissingDetail } from '@/lib/seo/slug-redirect';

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
