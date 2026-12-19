/**
 * HOS-3161 — a destination URL of more than one segment is never rendered: when
 * it resolves to a destination it answers 301 to the flat `/{lang}/destinos/{slug}/`
 * URL (keeping a listing subroute such as `/alojamientos/`), and when it does
 * not resolve it keeps its 404.
 *
 * The decision is pure; only the site URL is replaced. The page wiring is
 * checked in `test/pages/retired-slug-redirect-wiring.test.ts`.
 */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ getSiteUrl: () => 'https://hospeda.com.ar/' }));

import {
    DESTINATION_SUBROUTES,
    redirectResolvedDestinationPath,
    splitDestinationSubroute
} from '@/lib/seo/destination-path-redirect';
import { resolveHierarchicalDestinationRedirect } from '@/lib/seo/slug-redirect';

const SITE = 'https://hospeda.com.ar';
const ENTITY_ID = '22222222-2222-4222-8222-222222222222';
const HIER = ['argentina', 'litoral', 'entre-rios', 'departamento-federacion', 'chajari'];
const LOCALES = ['es', 'en', 'pt'] as const;

function makeLocals(): App.Locals {
    return { cacheTags: new Set<string>() } as unknown as App.Locals;
}

const chajari = { id: ENTITY_ID, slug: 'chajari' };

function redirect(overrides: Partial<Parameters<typeof redirectResolvedDestinationPath>[0]> = {}) {
    return redirectResolvedDestinationPath({
        segments: HIER,
        subroute: [],
        destination: chajari,
        locale: 'es',
        locals: makeLocals(),
        headers: new Headers(),
        search: '',
        ...overrides
    });
}

describe('splitDestinationSubroute', () => {
    it('leaves a plain hierarchical path whole', () => {
        // Act
        const result = splitDestinationSubroute({ segments: HIER });

        // Assert
        expect(result).toEqual({ segments: HIER, subroute: [] });
    });

    it.each(DESTINATION_SUBROUTES)('strips a trailing /%s/ from a hierarchical path', (sub) => {
        // Act
        const result = splitDestinationSubroute({ segments: [...HIER, sub] });

        // Assert
        expect(result).toEqual({ segments: HIER, subroute: [sub] });
    });

    it('strips a paginated subroute (/alojamientos/page/3/)', () => {
        const result = splitDestinationSubroute({
            segments: [...HIER, 'alojamientos', 'page', '3']
        });

        expect(result).toEqual({ segments: HIER, subroute: ['alojamientos', 'page', '3'] });
    });

    it('never mistakes a flat URL with a subroute for a hierarchical path', () => {
        // A one-segment prefix is the flat `[slug]/<sub>/` route; it is not split.
        expect(splitDestinationSubroute({ segments: ['chajari', 'alojamientos'] })).toEqual({
            segments: ['chajari', 'alojamientos'],
            subroute: []
        });
        expect(splitDestinationSubroute({ segments: ['chajari', 'eventos', 'page', '2'] })).toEqual(
            { segments: ['chajari', 'eventos', 'page', '2'], subroute: [] }
        );
    });

    it.each([
        ['an unknown last segment', [...HIER, 'mapa']],
        ['a page without a number', [...HIER, 'alojamientos', 'page']],
        ['a page zero', [...HIER, 'alojamientos', 'page', '0']],
        ['a non-numeric page', [...HIER, 'alojamientos', 'page', 'x']],
        ['a page with no subroute', [...HIER, 'page', '2']]
    ])('does not split %s', (_label, segments) => {
        expect(splitDestinationSubroute({ segments })).toEqual({ segments, subroute: [] });
    });

    it('lists exactly the subroutes the flat [slug] route serves', () => {
        // Arrange: the directories under pages/[lang]/destinos/[slug]/.
        const dir = resolve(__dirname, '../../../src/pages/[lang]/destinos/[slug]');
        const served = readdirSync(dir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort();

        // Assert
        expect([...DESTINATION_SUBROUTES].sort()).toEqual(served);
    });
});

describe('redirectResolvedDestinationPath', () => {
    for (const locale of LOCALES) {
        it(`answers 301 from a resolving hierarchical path to /${locale}/destinos/<slug>/`, () => {
            // Act
            const response = redirect({ locale });

            // Assert
            expect(response?.status).toBe(301);
            expect(response?.headers.get('Location')).toBe(`${SITE}/${locale}/destinos/chajari/`);
        });

        it(`keeps the subroute on /${locale}/: hierarchical + /alojamientos/page/2/ → flat + same`, () => {
            const response = redirect({ locale, subroute: ['alojamientos', 'page', '2'] });

            expect(response?.status).toBe(301);
            expect(response?.headers.get('Location')).toBe(
                `${SITE}/${locale}/destinos/chajari/alojamientos/page/2/`
            );
        });
    }

    it('redirects a two-segment province path too (/argentina/litoral/entre-rios/ → /entre-rios/)', () => {
        const response = redirect({
            segments: ['argentina', 'litoral', 'entre-rios'],
            destination: { id: ENTITY_ID, slug: 'entre-rios' }
        });

        expect(response?.headers.get('Location')).toBe(`${SITE}/es/destinos/entre-rios/`);
    });

    it('is null for the flat URL, which renders the page', () => {
        expect(redirect({ segments: ['chajari'] })).toBeNull();
    });

    it('points to the slug the API returned, never a raw path segment', () => {
        const response = redirect({ destination: { id: ENTITY_ID, slug: 'chajari-real' } });

        expect(response?.headers.get('Location')).toBe(`${SITE}/es/destinos/chajari-real/`);
    });

    it('preserves the query string on a private (never shared) redirect', () => {
        const locals = makeLocals();

        const response = redirect({ locals, search: '?utm_source=x&a=1' });

        expect(response?.headers.get('Location')).toBe(
            `${SITE}/es/destinos/chajari/?utm_source=x&a=1`
        );
        expect(response?.headers.get('Cache-Control')).toBe('private, no-cache');
        expect(locals.cacheTags.size).toBe(0);
    });

    it('is shared-cacheable and tagged with the destination when there is no query', () => {
        const locals = makeLocals();

        const response = redirect({ locals });

        expect(response?.headers.get('Cache-Control')).toMatch(/^public, s-maxage=/);
        expect([...locals.cacheTags].join(' ')).toContain(ENTITY_ID);
    });

    it.each([
        ['no id', { slug: 'chajari' }],
        ['an empty id', { id: '', slug: 'chajari' }],
        ['no slug', { id: ENTITY_ID }],
        ['a slug without a slug shape', { id: ENTITY_ID, slug: '//evil.example' }]
    ])('answers 404 (never renders the hierarchical URL) for a destination with %s', (_l, destination) => {
        const response = redirect({ destination });

        expect(response?.status).toBe(404);
        expect(response?.headers.get('Location')).toBeNull();
    });
});

describe('resolveHierarchicalDestinationRedirect with a subroute (unresolvable old path)', () => {
    it('301s an old hierarchical path + subroute to flat + the same subroute', async () => {
        const response = await resolveHierarchicalDestinationRedirect({
            status: 404,
            segments: ['argentina', 'departamento-viejo', 'chajari'],
            subroute: ['eventos'],
            fetchBySlug: vi.fn(async () => ({ ok: true, data: chajari })),
            locale: 'en',
            locals: makeLocals(),
            headers: new Headers(),
            search: '?q=1'
        });

        expect(response?.status).toBe(301);
        expect(response?.headers.get('Location')).toBe(`${SITE}/en/destinos/chajari/eventos/?q=1`);
    });

    it('stays null (the page answers 404) when nothing resolves', async () => {
        const response = await resolveHierarchicalDestinationRedirect({
            status: 404,
            segments: ['argentina', 'no-existe'],
            subroute: ['alojamientos'],
            fetchBySlug: vi.fn(async () => ({ ok: false })),
            locale: 'es',
            locals: makeLocals(),
            headers: new Headers(),
            search: ''
        });

        expect(response).toBeNull();
    });
});
