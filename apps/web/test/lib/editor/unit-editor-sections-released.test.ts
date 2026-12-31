/**
 * @file unit-editor-sections-released.test.ts
 * @description The editor as it will be once the common areas page ships too
 * (HOS-55: U7.5 dropped `unreleased` from the units, U7.9 drops the last one). The presentation is mocked without the
 * flag, so the family rule is tested on its own and not hidden behind it.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/editor/listing-section-presentation', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/lib/editor/listing-section-presentation')>();
    return {
        ...actual,
        LISTING_SECTION_PRESENTATION: {
            ...actual.LISTING_SECTION_PRESENTATION,
            accommodation: Object.fromEntries(
                Object.entries(actual.LISTING_SECTION_PRESENTATION.accommodation).map(
                    ([id, { unreleased: _shipped, ...presentation }]) => [id, presentation]
                )
            )
        }
    };
});

const load = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/accommodation-editor-data', () => ({ loadAccommodationEditorData: load }));
vi.mock('@/lib/account/publisher-access', () => ({
    canAccessPublisherArea: () => true,
    publisherDenyRedirect: () => '/deny'
}));

const { buildAccommodationEditorRegistry, findEditorSectionBySlug } = await import(
    '@/lib/editor/accommodation-editor-sections'
);
const { buildEditorNavModel } = await import('@/lib/editor/editor-route-nav-model');
const { resolveEditorPage } = await import('@/lib/editor/resolve-editor-page');

function navSections(family: 'SINGLE' | 'COMPLEX' | 'HOTEL') {
    const registry = buildAccommodationEditorRegistry({
        sectionStates: {},
        family,
        unitNoun: family === 'SINGLE' ? null : 'CABIN'
    });
    return buildEditorNavModel({
        locale: 'es',
        registry,
        entityId: 'acc-1',
        currentSectionId: null
    }).flatMap((group) => group.links.map((link) => link.sectionId));
}

describe('units and common areas once their pages ship', () => {
    it('never shows them in a common listing', () => {
        const sections = navSections('SINGLE');

        // Translations stays hidden: nothing answered its visibility key.
        expect(sections).toHaveLength(12);
        expect(sections).not.toContain('units');
        expect(sections).not.toContain('commonAreas');
    });

    it.each([
        'COMPLEX',
        'HOTEL'
    ] as const)('puts the units after the basic data in a %s', (family) => {
        const sections = navSections(family);

        expect(sections.slice(0, 4)).toEqual(['basicInfo', 'units', 'capacityPricing', 'location']);
        expect(sections).toContain('commonAreas');
        expect(sections).toHaveLength(14);
    });

    it('finds their slugs only in a complex or hotel', () => {
        for (const slug of ['unidades', 'areas-comunes']) {
            expect(findEditorSectionBySlug({ slug, family: 'SINGLE' })).toBeUndefined();
            expect(findEditorSectionBySlug({ slug, family: 'COMPLEX' })?.slug).toBe(slug);
            expect(findEditorSectionBySlug({ slug })?.slug).toBe(slug);
        }
    });

    it.each([
        [undefined, '/es/mi-cuenta/propiedades/acc-1/editar/'],
        ['COMPLEX', undefined]
    ])('opens the units page by family (%s)', async (family, redirectedTo) => {
        load.mockResolvedValue({
            status: 'ok',
            data: { accommodation: { ownerId: 'u1', ...(family ? { family } : {}) } }
        });
        const astro = {
            locals: { locale: 'es', user: { id: 'u1', permissions: [] } },
            params: { id: 'acc-1' },
            url: new URL('http://localhost/es/x'),
            request: new Request('http://localhost/es/x'),
            redirect: (to: string) => new Response(null, { headers: { location: to } })
        };

        const resolution = await resolveEditorPage({
            astro: astro as unknown as Parameters<typeof resolveEditorPage>[0]['astro'],
            sectionSlug: 'unidades'
        });

        expect(resolution.redirect?.headers.get('location') ?? undefined).toBe(redirectedTo);
    });
});
