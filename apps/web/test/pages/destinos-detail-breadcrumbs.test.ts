import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
    type BreadcrumbInputItem,
    buildBreadcrumbListJsonLd,
    buildBreadcrumbTrail
} from '@/lib/navigation/breadcrumb-trail';
import { buildDestinationAncestorItems } from '@/lib/seo/destination-breadcrumb';

const source = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/destinos/[...path].astro'),
    'utf8'
);
// Execute the page's actual construction with API doubles, preserving the
// network/error boundary without loading unrelated destination sections.
const block = source.slice(
    source.indexOf('// --- Breadcrumbs '),
    source.indexOf('// --- TouristDestination JSON-LD')
);

type AncestorsRead = { readonly ok: boolean; readonly data?: unknown } | Error;

/** The ancestor chain of Chajarí as `GET /destinations/:id/ancestors` returns it (root first). */
const CHAJARI_ANCESTORS = [
    { name: 'Argentina', slug: 'argentina' },
    { name: 'Litoral Argentino', slug: 'litoral' },
    { name: 'Entre Ríos', slug: 'entre-rios' },
    { name: 'Departamento Federación', slug: 'departamento-federacion' }
] as const;

/**
 * Runs the page's real breadcrumb block (HOS-3154: built from the destination's
 * ancestor chain, not from the flat URL) with the real
 * `buildDestinationAncestorItems` and a doubled `getAncestors`.
 */
async function loadTrail({
    ancestors = { ok: true, data: { ancestors: CHAJARI_ANCESTORS } }
}: {
    readonly ancestors?: AncestorsRead;
} = {}) {
    const getAncestors =
        ancestors instanceof Error
            ? vi.fn().mockRejectedValue(ancestors)
            : vi.fn().mockResolvedValue(ancestors);
    const markResponseDegraded = vi.fn();
    const items: BreadcrumbInputItem[] = await runInNewContext(
        `(async () => { ${block}; return breadcrumbItems; })()`,
        {
            destId: 'chajari-id',
            name: 'Chajarí',
            destinationsApi: { getAncestors },
            buildDestinationAncestorItems,
            breadcrumbLabel: () => 'Destinos',
            t: vi.fn(),
            Astro: { locals: {} },
            markResponseDegraded
        }
    );
    return { items, getAncestors, markResponseDegraded };
}

describe('destination detail breadcrumb names (HOS-3154: ancestor chain, flat URLs)', () => {
    it("a city's trail and BreadcrumbList carry its department and full ancestor chain with flat URLs", async () => {
        // Act
        const { items, getAncestors, markResponseDegraded } = await loadTrail();

        // Assert: the chain comes from the destination itself, not from URL segments.
        expect(getAncestors).toHaveBeenCalledWith({ id: 'chajari-id' });
        expect(items).toEqual([
            { label: 'Destinos', path: 'destinos' },
            { label: 'Argentina', path: 'destinos/argentina' },
            { label: 'Litoral Argentino', path: 'destinos/litoral' },
            { label: 'Entre Ríos', path: 'destinos/entre-rios' },
            { label: 'Departamento Federación', path: 'destinos/departamento-federacion' },
            { label: 'Chajarí' }
        ]);
        const input = { items, locale: 'es' as const, homeLabel: 'Inicio' };
        const { entries } = buildBreadcrumbTrail(input);
        expect(entries.map((entry) => entry.label)).toEqual([
            'Inicio',
            'Destinos',
            'Argentina',
            'Litoral Argentino',
            'Entre Ríos',
            'Departamento Federación'
        ]);
        const jsonLd = buildBreadcrumbListJsonLd({
            ...input,
            siteOrigin: 'https://hospeda.test',
            currentPath: '/es/destinos/chajari/'
        });
        expect(jsonLd.itemListElement.map((entry) => entry.name)).toEqual([
            ...entries.map((entry) => entry.label),
            'Chajarí'
        ]);
        // Every ancestor links to its FLAT /destinos/<slug>/ URL.
        const urlOf = (label: string) =>
            jsonLd.itemListElement.find((entry) => entry.name === label)?.item;
        expect(urlOf('Departamento Federación')).toBe(
            'https://hospeda.test/es/destinos/departamento-federacion/'
        );
        expect(urlOf('Entre Ríos')).toBe('https://hospeda.test/es/destinos/entre-rios/');
        expect(jsonLd.itemListElement.at(-1)?.item).toBe(
            'https://hospeda.test/es/destinos/chajari/'
        );
        expect(markResponseDegraded).not.toHaveBeenCalled();
    });

    it('a root destination (no ancestors) shows only Destinos and itself', async () => {
        // Act
        const { items, markResponseDegraded } = await loadTrail({
            ancestors: { ok: true, data: { ancestors: [] } }
        });

        // Assert
        expect(items).toEqual([{ label: 'Destinos', path: 'destinos' }, { label: 'Chajarí' }]);
        expect(markResponseDegraded).not.toHaveBeenCalled();
    });

    it('omits an unnamed ancestor and marks the response degraded', async () => {
        // Act
        const { items, markResponseDegraded } = await loadTrail({
            ancestors: {
                ok: true,
                data: {
                    ancestors: [
                        { name: ' ', slug: 'entre-rios' },
                        { name: 'Departamento Federación', slug: 'departamento-federacion' }
                    ]
                }
            }
        });

        // Assert
        expect(items.map((item) => item.label)).toEqual([
            'Destinos',
            'Departamento Federación',
            'Chajarí'
        ]);
        expect(markResponseDegraded).toHaveBeenCalledOnce();
    });

    it.each([
        { ancestors: { ok: false } },
        { ancestors: new Error('Unavailable') }
    ])('a failed ancestor read keeps a minimal trail and marks the response degraded: %j', async (failure) => {
        // Act
        const { items, markResponseDegraded } = await loadTrail(failure);

        // Assert
        expect(items).toEqual([{ label: 'Destinos', path: 'destinos' }, { label: 'Chajarí' }]);
        expect(markResponseDegraded).toHaveBeenCalledOnce();
    });

    it('mounts one intrinsic trail and suppresses it for thin noindex destinations', () => {
        expect(source).toMatch(/<Breadcrumbs\s+slot="breadcrumbs"/);
        expect(source).toContain('items={breadcrumbItems}');
        expect(source).toContain('jsonLd={!isThinContent}');
        expect(source).not.toContain('BreadcrumbJsonLd');
        expect(source).not.toContain('segment.replace(');
    });

    it('HOS-3161: ancestors that carry a hierarchical `path` still link flat, never to the path', async () => {
        // Arrange: the API row also carries the materialized path.
        const withPaths = CHAJARI_ANCESTORS.map((ancestor, index) => ({
            ...ancestor,
            path: `/${CHAJARI_ANCESTORS.slice(0, index + 1)
                .map((a) => a.slug)
                .join('/')}`
        }));

        // Act
        const { items } = await loadTrail({
            ancestors: { ok: true, data: { ancestors: withPaths } }
        });
        const jsonLd = buildBreadcrumbListJsonLd({
            items,
            locale: 'es',
            homeLabel: 'Inicio',
            siteOrigin: 'https://hospeda.test',
            currentPath: '/es/destinos/chajari/'
        });

        // Assert
        for (const entry of jsonLd.itemListElement) {
            expect(entry.item).not.toMatch(/\/destinos\/[^/]+\/[^/]+\/[^/]+\//);
        }
        expect(jsonLd.itemListElement.map((entry) => entry.item)).toContain(
            'https://hospeda.test/es/destinos/departamento-federacion/'
        );
    });

    it('HOS-3161: the BreadcrumbList current item is the request path, which can only be flat', () => {
        // No override: the page renders only after the hierarchical 301
        // (`redirectResolvedDestinationPath`), so the pathname is /destinos/<slug>/.
        expect(source).not.toMatch(/<Breadcrumbs[^>]*canonicalPath=/);
        expect(
            source.indexOf('if (hierarchicalRedirect) return hierarchicalRedirect;')
        ).toBeLessThan(source.indexOf('<Breadcrumbs'));
        expect(
            source.indexOf('if (hierarchicalRedirect) return hierarchicalRedirect;')
        ).toBeGreaterThan(-1);
    });
});
