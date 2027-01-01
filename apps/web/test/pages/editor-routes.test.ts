/**
 * @file editor-routes.test.ts
 * @description Guards the editor's page routes (HOS-318 T-027 / T-031).
 *
 * Rehomed from `editar-astro.test.ts`, `AccommodationEditor.faq-mount.test.ts`
 * and `AccommodationEditor.featured-mount.test.ts`, which asserted against the
 * single page those three tested. Their assertions survive here, now spread
 * across the eleven routes that replaced it.
 *
 * The last block is the new one and the most valuable: a static guard that no
 * page mounts a section it does not own (AC-7). Without it a future edit could
 * quietly re-import the calendar into another route and undo the weight win with
 * nothing failing.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    ACCOMMODATION_EDITOR_REGISTRY,
    ACCOMMODATION_EDITOR_SECTIONS
} from '@/lib/editor/accommodation-editor-sections';

const ROUTES_DIR = resolve(__dirname, '../../src/pages/[lang]/mi-cuenta/propiedades/[id]/editar');

/** Reads one route file's source. */
function readRoute(file: string): string {
    return readFileSync(resolve(ROUTES_DIR, file), 'utf8');
}

/** Every `.astro` route file in the editor directory. */
const ROUTE_FILES = readdirSync(ROUTES_DIR).filter((file) => file.endsWith('.astro'));

/**
 * The unit list lives in a folder, because the pages of each group hang from it (HOS-55). It is
 * not a section of a common listing, so the registry of these tests does not have it.
 */
describe('editor routes: the unit list of a complex or hotel (HOS-55)', () => {
    const page = readRoute('unidades/index.astro');

    it('goes through the same front door as every section, and loads its own component alone', () => {
        expect(page).toContain('export const prerender = false');
        expect(page).toContain("guardPublisherArea({ astro: Astro, area: 'accommodationEdit' })");
        expect(page).toContain("sectionSlug: 'unidades'");
        expect(page).toMatch(/if \(resolution\.redirect\) return resolution\.redirect/);
        expect(page).toContain('<EditorSectionLayout');
        expect(page).not.toMatch(/\bfetch\(/);
        expect(page).not.toMatch(/<h1[\s>]/);
        for (const file of ROUTE_FILES)
            expect(readRoute(file), file).not.toContain('UnitGroupList');
    });

    it('has a page for each group, which saves with the bar and hides what is not of the listing', () => {
        const groupPage = readRoute('unidades/[groupId].astro');

        expect(groupPage).toContain('export const prerender = false');
        expect(groupPage).toContain(
            "guardPublisherArea({ astro: Astro, area: 'accommodationEdit' })"
        );
        expect(groupPage).toContain("sectionSlug: 'unidades'");
        expect(groupPage).toMatch(/if \(resolution\.redirect\) return resolution\.redirect/);
        expect(groupPage).toMatch(
            /view\.kind === 'notFound'\) \{\s*return Astro\.rewrite\(buildAccountNotFoundTarget\(\{ locale, back: 'properties' \}\)\)/
        );
        expect(groupPage).toContain('saveModel="bar"');
        expect(groupPage).toContain('currency={resolveUnitGroupCurrency({');
        expect(groupPage).not.toMatch(/\bfetch\(/);
        expect(groupPage).not.toMatch(/<h1[\s>]/);
        for (const file of [...ROUTE_FILES, 'unidades/index.astro'])
            expect(readRoute(file), file).not.toMatch(/UnitGroupForm|saveModel=/);
    });
});

/** Not a section of a common listing either, so the registry of these tests does not have it. */
const COMMON_AREAS_ROUTE = 'areas-comunes.astro';

describe('editor routes: the common areas of a complex or hotel (HOS-55)', () => {
    const page = readRoute(COMMON_AREAS_ROUTE);

    it('goes through the same front door as every section, and loads its own component alone', () => {
        expect(page).toContain('export const prerender = false');
        expect(page).toContain("guardPublisherArea({ astro: Astro, area: 'accommodationEdit' })");
        expect(page).toContain("sectionSlug: 'areas-comunes'");
        expect(page).toMatch(/if \(resolution\.redirect\) return resolution\.redirect/);
        expect(page).toContain('<EditorSectionLayout');
        expect(page).not.toMatch(/\bfetch\(/);
        expect(page).not.toMatch(/<h1[\s>]/);
        for (const file of ROUTE_FILES.filter((file) => file !== COMMON_AREAS_ROUTE))
            expect(readRoute(file), file).not.toContain('CommonAreasSection');
    });
});

/** Section components that must appear on exactly one route each. */
const SECTION_COMPONENTS: Readonly<Record<string, string>> = {
    PhotoSection: 'fotos.astro',
    VideoSection: 'fotos.astro',
    FaqSection: 'preguntas.astro',
    CalendarSectionGate: 'calendario.astro',
    ListingTranslationsSection: 'traducciones.astro',
    ExternalReputationSection: 'reputacion.astro',
    BasicsForm: 'datos.astro',
    CapacityPricingForm: 'capacidad-precio.astro',
    LocationForm: 'ubicacion.astro',
    ServicesForm: 'servicios.astro',
    PoliciesForm: 'politicas.astro',
    ContactForm: 'contacto.astro',
    SeoForm: 'seo.astro'
};

describe('editor routes — one file per section', () => {
    it('should have a route file for every registry section, plus the hub', () => {
        const expected = ACCOMMODATION_EDITOR_REGISTRY.sections.map(
            (section) => `${section.slug}.astro`
        );

        for (const file of expected) {
            expect(ROUTE_FILES, `missing route file ${file}`).toContain(file);
        }
        expect(ROUTE_FILES).toContain('index.astro');
    });

    it('should have no route file without a matching registry section', () => {
        const known = new Set([
            ...ACCOMMODATION_EDITOR_REGISTRY.sections.map((section) => `${section.slug}.astro`),
            'index.astro',
            COMMON_AREAS_ROUTE
        ]);

        for (const file of ROUTE_FILES) {
            expect(known, `route file ${file} matches no registry section`).toContain(file);
        }
    });

    it('should render every route through the shared editor layout', () => {
        for (const file of ROUTE_FILES) {
            expect(readRoute(file), `${file} does not use EditorSectionLayout`).toContain(
                'EditorSectionLayout'
            );
        }
    });

    it('should be SSR on every route', () => {
        for (const file of ROUTE_FILES) {
            expect(readRoute(file), file).toContain('export const prerender = false');
        }
    });
});

describe('editor routes — shared front door', () => {
    it('should resolve auth, id and data through resolveEditorPage on every route', () => {
        // The guard, the id check and the load live in one place precisely so a
        // new route cannot forget one of them.
        for (const file of ROUTE_FILES) {
            expect(readRoute(file), file).toContain('resolveEditorPage');
        }
    });

    it('should return the resolver redirect on every route', () => {
        for (const file of ROUTE_FILES) {
            expect(readRoute(file), file).toMatch(
                /if \(resolution\.redirect\) return resolution\.redirect/
            );
        }
    });

    it('should not call fetch() directly in any route', () => {
        // The pre-split page did, in violation of apps/web's own rule. Copying
        // that into ten pages is exactly what the shared loader prevents.
        for (const file of ROUTE_FILES) {
            expect(readRoute(file), `${file} calls fetch() directly`).not.toMatch(/\bfetch\(/);
        }
    });
});

describe('editor routes — the hub never redirects (D-8)', () => {
    it('should not redirect the hub to a section', () => {
        // A redirect here traps the back button: section → hub → forward again.
        const hub = readRoute('index.astro');
        const code = hub.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

        for (const section of ACCOMMODATION_EDITOR_REGISTRY.sections) {
            expect(code, `hub redirects to ${section.slug}`).not.toContain(
                `Astro.redirect('${section.slug}`
            );
        }
    });

    it('should render the hub list component', () => {
        expect(readRoute('index.astro')).toContain('ListingHub');
    });
});

describe('editor routes — section isolation (AC-7)', () => {
    it('should mount each section component on exactly one route', () => {
        for (const [component, owner] of Object.entries(SECTION_COMPONENTS)) {
            const importers = ROUTE_FILES.filter((file) =>
                new RegExp(`import\\s*\\{[^}]*\\b${component}\\b`).test(readRoute(file))
            );

            expect(
                importers,
                `${component} should be imported only by ${owner}, but is imported by: ${importers.join(', ')}`
            ).toEqual([owner]);
        }
    });

    it('should keep the heaviest components off every other route', () => {
        // The whole weight argument of HOS-318: the calendar, the reputation
        // panel, the FAQ editor and the translation panel are the four biggest
        // components in the editor. Each must load on its own route only.
        const heavy = [
            'CalendarSection',
            'ExternalReputationSection',
            'FaqSection',
            'ListingTranslationsSection'
        ];

        for (const component of heavy) {
            const owner = SECTION_COMPONENTS[component];
            for (const file of ROUTE_FILES) {
                if (file === owner) continue;
                expect(readRoute(file), `${file} pulls in ${component}`).not.toContain(
                    `import { ${component} }`
                );
            }
        }
    });
});

describe('editor pages follow the /mi-cuenta conventions', () => {
    // HOS-1080 moved the shell's body into `EditorShellLayout.astro`, which
    // every vertical's editor now renders through; `EditorSectionLayout.astro`
    // is the accommodation adapter over it. The conventions below are
    // properties of the SHELL, so they are asserted there — asserting them on
    // the adapter would pass vacuously, since the adapter contains no markup.
    const LAYOUT = readFileSync(
        resolve(__dirname, '../../src/layouts/EditorShellLayout.astro'),
        'utf8'
    );

    /** Strips comments — an absence claim must be made against code, not prose. */
    function codeOf(source: string): string {
        return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    }

    it('should NOT wrap content in the public-site section wrapper', () => {
        // `.section` carries `padding-block: var(--space-section)` — 120px, the
        // public-site rhythm. The pre-split editor used it and every editor page
        // started far down the viewport. Account pages render their content
        // directly inside AccountLayout instead.
        expect(codeOf(LAYOUT)).not.toMatch(/class="section"/);
        expect(codeOf(LAYOUT)).not.toMatch(/class="section__container"/);

        for (const file of ROUTE_FILES) {
            expect(
                codeOf(readRoute(file)),
                `${file} reintroduces the .section wrapper`
            ).not.toMatch(/class="section"/);
        }
    });

    it('should have a comment-stripper that actually strips (guard on the guard)', () => {
        // The assertion above is only meaningful if codeOf really drops
        // comments — the layout's own JSDoc explains why it avoids `.section`.
        expect(LAYOUT).toContain('class="section"');
        expect(codeOf(LAYOUT).length).toBeLessThan(LAYOUT.length);
    });

    it('should use the kit page header for its single h1 (HOS-2493)', () => {
        expect(codeOf(LAYOUT)).toContain("from '@/components/account/ui'");
        expect(codeOf(LAYOUT)).toMatch(/<PageHeader\b/);
    });

    it('should render no bespoke h1 on any route', () => {
        // AccountPageHeader owns that role; a second one would give the page two
        // top-level headings.
        for (const file of ROUTE_FILES) {
            expect(readRoute(file), `${file} renders its own <h1>`).not.toMatch(/<h1[\s>]/);
        }
    });

    it('gives the way back through shared account/list/entity breadcrumbs', () => {
        expect(codeOf(LAYOUT)).toContain('breadcrumbs={breadcrumbs}');
        expect(codeOf(LAYOUT)).toContain('buildAccountBreadcrumbs(');
        expect(codeOf(LAYOUT)).not.toContain('back={back}');
    });
});

describe('editor routes — navigation feel (T-025)', () => {
    it('should inherit View Transitions through the layout chain', () => {
        // Every editor page renders through EditorSectionLayout →
        // EditorShellLayout → AccountLayout → BaseLayout, and BaseLayout mounts
        // ClientRouter. So navigating between sections animates instead of
        // flashing — a hard page swap reads to this editor's audience as "the
        // screen got away from me". Asserted here so a future layout change
        // cannot quietly drop it.
        const base = readFileSync(resolve(__dirname, '../../src/layouts/BaseLayout.astro'), 'utf8');
        const account = readFileSync(
            resolve(__dirname, '../../src/layouts/AccountLayout.astro'),
            'utf8'
        );
        const accountShell = readFileSync(
            resolve(__dirname, '../../src/layouts/AccountShell.astro'),
            'utf8'
        );
        const adapter = readFileSync(
            resolve(__dirname, '../../src/layouts/EditorSectionLayout.astro'),
            'utf8'
        );
        const shell = readFileSync(
            resolve(__dirname, '../../src/layouts/EditorShellLayout.astro'),
            'utf8'
        );

        expect(base).toContain('<ClientRouter />');
        // AccountLayout → AccountShell → BaseLayout (HOS-2508 removed the legacy frame).
        expect(account).toContain('AccountShell');
        expect(accountShell).toContain('BaseLayout');
        expect(adapter).toContain('EditorShellLayout');
        expect(shell).toContain('AccountLayout');
    });

    it('should keep the nav column stretched so the sticky sidebar can travel', () => {
        const shell = readFileSync(
            resolve(__dirname, '../../src/layouts/EditorShellLayout.astro'),
            'utf8'
        );

        expect(shell).toContain('.editor-shell__column');
        expect(shell).toContain('align-self: stretch;');
    });
});

describe('editor routes — preserved behaviours', () => {
    it('should preload FAQs on the questions route (HOS-393 SSR-first)', () => {
        const source = readRoute('preguntas.astro');

        expect(source).toContain("'faqs'");
        expect(source).toContain('initialFaqs={data.faqs}');
    });

    it('should keep the entitlement gate around the calendar', () => {
        // HOS-2503: the route mounts CalendarSectionGate, which wraps the shared
        // PlanEntitlementGate on `can_use_calendar` and swaps only the locked look.
        const source = readRoute('calendario.astro');
        const gate = readFileSync(
            resolve(__dirname, '../../src/components/host/editor/CalendarSectionGate.client.tsx'),
            'utf8'
        );

        expect(source).toContain('<CalendarSectionGate');
        expect(source).toContain('CALENDAR_ENTITLEMENT');
        expect(gate).toContain('<PlanEntitlementGate');
        expect(gate).toContain("CALENDAR_ENTITLEMENT = 'can_use_calendar'");
        expect(gate).toContain('<CalendarSection');
    });

    it('should not mount an owner-facing featured toggle anywhere (HOS-929)', () => {
        // The 2026-08-29 owner decision retired the self-service toggle:
        // holding the FEATURED_LISTING entitlement (plan or addon) now
        // features the listing automatically, with no second owner gesture.
        expect(readRoute('index.astro')).not.toContain('FeaturedToggleSection');
        expect(ACCOMMODATION_EDITOR_SECTIONS.map((section) => section.id)).not.toContain(
            'featured'
        );
    });

    it('should request the amenity catalog on the services route only', () => {
        for (const file of ROUTE_FILES) {
            const wantsCatalog = readRoute(file).includes("'catalog'");

            expect(wantsCatalog, `${file} requests the catalog`).toBe(file === 'servicios.astro');
        }
    });
});

describe('editor routes — the listing family (HOS-55)', () => {
    it('should hand the listing to the shell on every route', () => {
        for (const file of ROUTE_FILES) {
            expect(readRoute(file), file).toMatch(/accommodation=\{(data\.)?accommodation\}/);
        }
    });

    it('should build the hub from the listing family and title «Estadía»', () => {
        expect(readRoute('index.astro')).toContain('family: accommodation.family');
        expect(readRoute('index.astro')).toContain('readFamilyReadiness({ accommodation })');
        expect(readRoute('capacidad-precio.astro')).toContain('t(ACCOMMODATION_STAY_LABEL_KEY');
    });
});
