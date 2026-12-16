/**
 * @file json-ld-coverage.test.ts
 * @description Integration test asserting that every detail page that
 * renders <Breadcrumbs /> also emits BreadcrumbList JSON-LD, and that
 * each detail page emits its primary entity JSON-LD plus any
 * page-specific structured data (FAQPage, AboutPage, Offer).
 *
 * SPEC-096 / REQ-096-37 (T-068).
 * SPEC-157 REQ-7: updated to reflect typed-component pattern (no more
 * inline JSON-LD objects in detail pages — the typed components own the schema).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    buildArticleLinks,
    buildLodgingLink,
    readJsonLdDate
} from '../../src/lib/seo/entity-jsonld';
import { serializeJsonLd } from '../../src/lib/seo/jsonld-output';
import { assertOutput, buildOutputFixtures, siteUrl } from './json-ld-output-fixtures';

describe('Serialized JSON-LD URLs and graph links (HOS-3084 / HOS-3100)', () => {
    const fixtures = buildOutputFixtures();

    it.each(
        Object.entries(fixtures)
    )('validates nested URLs and blank strings for %s', (_name, data) => {
        assertOutput({ data });
    });

    it.each([
        '/relative/',
        'http://localhost:4321/es/',
        'https://other.test/es/',
        `${siteUrl}/es//x/`
    ])('rejects noncanonical nested references: %s', (id) => {
        expect(() => assertOutput({ data: { publisher: { '@id': id } } })).toThrow();
    });

    it('links WebSite and the publisher and fallback author to the same Organization', () => {
        const id = `${siteUrl}/#organization`;
        expect(fixtures.organization['@id']).toBe(id);
        expect(fixtures.website).toMatchObject({
            '@id': `${siteUrl}/#website`,
            publisher: { '@id': id }
        });
        const article = JSON.parse(serializeJsonLd({ data: fixtures.article, siteUrl }));
        expect(article).toMatchObject({
            author: { '@type': 'Organization', '@id': id, name: 'Hospeda', url: `${siteUrl}/` },
            publisher: {
                '@type': 'Organization',
                '@id': id,
                name: 'Hospeda',
                url: `${siteUrl}/`,
                logo: { '@type': 'ImageObject', url: fixtures.organization.logo }
            },
            mainEntityOfPage: { '@type': 'WebPage', '@id': fixtures.article.url },
            inLanguage: 'es'
        });
    });

    it('credits a real author as a Person and uses a typed destination node on both pages', () => {
        const article = buildArticleLinks({
            url: fixtures.article.url,
            inLanguage: 'es',
            author: { name: 'Ana' }
        });
        expect(article.author).toMatchObject({ '@type': 'Person', name: 'Ana' });
        const id = `${siteUrl}/es/destinos/colon/#place`;
        expect(fixtures.destination['@id']).toBe(id);
        expect(fixtures.lodgingPlace).toMatchObject({ '@id': id, '@type': 'TouristDestination' });
        expect(fixtures.lodging['@id']).toBe(`${fixtures.lodging.url}#lodging`);
        expect(fixtures.lodging.containedInPlace).toEqual({ '@id': id });
        expect(buildLodgingLink({ url: fixtures.lodging.url }).containedInPlace).toBeUndefined();
    });

    it('keeps the public gallery and removes blank fields and blank array items', () => {
        const json = JSON.parse(serializeJsonLd({ data: fixtures.lodging, siteUrl }));
        expect(json.address).toEqual({ addressLocality: 'Colón' });
        expect(json.image).toHaveLength(2);
        expect(json.image[0]).toBe(`${siteUrl}/assets/cover.webp`);
        const gallery = new URL(json.image[1]);
        expect(gallery.origin).toBe(siteUrl);
        expect(gallery.searchParams.get('href')).toBe(fixtures.lodging.image[1]);
    });

    it('uses a real updatedAt timestamp and omits absent or invalid dates', () => {
        expect(readJsonLdDate({ value: '2026-11-08T12:00:00-03:00' })).toBe(
            '2026-11-08T15:00:00.000Z'
        );
        expect(readJsonLdDate({ value: undefined })).toBeUndefined();
        expect(readJsonLdDate({ value: 'invalid' })).toBeUndefined();
    });
});

const PAGES_DIR = resolve(__dirname, '../../src/pages/[lang]');
const TRANSFORMS_FILE = resolve(__dirname, '../../src/lib/api/transforms.ts');
const LISTING_BREADCRUMB_ROW_FILE = resolve(
    __dirname,
    '../../src/components/listing/header/ListingBreadcrumbRow.astro'
);
const LISTING_BREADCRUMB_ROW_IMPORT =
    "import ListingBreadcrumbRow from '@/components/listing/header/ListingBreadcrumbRow.astro'";

/**
 * The source that actually mounts `<Breadcrumbs />` for a detail page. The
 * three listing detail pages mount it through `ListingBreadcrumbRow`, which
 * puts the back button on the breadcrumb line (HOS-2987); every other detail
 * page mounts it directly.
 */
const breadcrumbHost = (pageSrc: string): string =>
    pageSrc.includes('<ListingBreadcrumbRow') && pageSrc.includes(LISTING_BREADCRUMB_ROW_IMPORT)
        ? readFileSync(LISTING_BREADCRUMB_ROW_FILE, 'utf8')
        : pageSrc;

/** Read a page source file relative to the pages directory. */
function readPage(relativePath: string): string {
    return readFileSync(resolve(PAGES_DIR, relativePath), 'utf8');
}

/** Detail-page contract: every detail page MUST emit these. */
const DETAIL_PAGES: ReadonlyArray<{
    name: string;
    file: string;
    /** Typed JSON-LD component (SPEC-157 REQ-7 pattern) */
    typedComponent: string;
    extras?: ReadonlyArray<string>;
}> = [
    {
        name: 'accommodation detail',
        file: 'alojamientos/[slug].astro',
        typedComponent: 'LodgingBusinessJsonLd',
        // FAQPage emitted conditionally when faqs.length > 0
        extras: ['FAQPageJsonLd']
    },
    {
        name: 'event detail',
        file: 'eventos/[slug].astro',
        typedComponent: 'EventJsonLd',
        extras: []
    },
    {
        name: 'destination detail',
        file: 'destinos/[...path].astro',
        typedComponent: 'PlaceJsonLd',
        extras: []
    },
    {
        name: 'post detail',
        file: 'publicaciones/[slug].astro',
        typedComponent: 'ArticleJsonLd',
        extras: []
    },
    {
        name: 'venue detail',
        file: 'comer-y-salir/[slug].astro',
        typedComponent: 'VenueJsonLd',
        extras: ['FAQPageJsonLd']
    },
    {
        name: 'experience detail',
        file: 'experiencias/[slug].astro',
        typedComponent: 'TouristAttractionJsonLd',
        extras: ['FAQPageJsonLd']
    }
];

/** Pages that emit FAQPage JSON-LD because they render FAQ-like sections. */
const FAQ_PAGES: ReadonlyArray<{ name: string; file: string }> = [
    { name: 'cookies policy', file: 'legal/cookies/index.astro' },
    { name: 'privacy policy', file: 'legal/privacidad/index.astro' },
    { name: 'terms', file: 'legal/terminos/index.astro' },
    { name: 'FAQ directory', file: 'preguntas-frecuentes/index.astro' },
    { name: 'destination detail', file: 'destinos/[...path].astro' }
];

function matchesFaqSlot({
    source,
    legal
}: {
    readonly source: string;
    readonly legal: boolean;
}): boolean {
    const slot = legal ? 'head' : 'head-extra';
    return new RegExp(`<FAQPageJsonLd\\s+slot=["']${slot}["']\\s+sections=\\{`).test(source);
}

/** Pages that emit AboutPage JSON-LD. */
const ABOUT_PAGES: ReadonlyArray<{ name: string; file: string }> = [
    { name: 'about us', file: 'nosotros/index.astro' },
    { name: 'benefits', file: 'beneficios/index.astro' }
];

/**
 * Pages that emit Offer / PriceSpecification JSON-LD.
 *
 * FOUR of the five pricing pages since HOS-1032 — the two that moved out of
 * `/suscriptores/` plus the two venue/experience verticals, which never had a pricing
 * URL before and so were never covered here.
 *
 * `/planes/aliados/precios/` is deliberately absent and must stay absent: it
 * publishes no amount (HOS-941 D-13, the owner's decision that an institution
 * and a corner shop are not quoted the same), and a `PriceSpecification` would
 * put the figure the visible page withholds into the field a search result
 * quotes. `pricing-ssr-runtime.test.ts` asserts that absence directly, so it is
 * held by a test rather than only by this omission.
 */
const PRICING_PAGES: ReadonlyArray<{ name: string; file: string }> = [
    { name: 'tourist pricing', file: 'planes/turistas/precios/index.astro' },
    { name: 'owner pricing', file: 'planes/anfitriones/precios/index.astro' },
    { name: 'venue pricing', file: 'planes/comer-y-salir/precios/index.astro' },
    { name: 'experience pricing', file: 'planes/experiencias/precios/index.astro' }
];

describe('JSON-LD coverage across pages (SPEC-096 REQ-096-37)', () => {
    describe('Detail pages emit primary entity + breadcrumb JSON-LD', () => {
        for (const page of DETAIL_PAGES) {
            describe(page.name, () => {
                const src = readPage(page.file);

                it('renders <Breadcrumbs /> visually', () => {
                    expect(breadcrumbHost(src)).toContain('<Breadcrumbs');
                });

                it(`imports typed JSON-LD component ${page.typedComponent}`, () => {
                    // SPEC-157 REQ-7: detail pages MUST use the typed component,
                    // not the generic JsonLd with an inline schema object.
                    expect(src).toContain(
                        `import ${page.typedComponent} from '@/components/seo/${page.typedComponent}.astro'`
                    );
                });

                it(`mounts <${page.typedComponent} /> into the head-extra slot`, () => {
                    expect(src).toMatch(new RegExp(`<${page.typedComponent}\\b`));
                });

                it('imports the shared intrinsic breadcrumb component', () => {
                    expect(breadcrumbHost(src)).toContain(
                        "import Breadcrumbs from '@/components/shared/navigation/Breadcrumbs.astro'"
                    );
                });

                it('mounts Breadcrumbs without manual JSON-LD', () => {
                    expect(breadcrumbHost(src)).toContain('<Breadcrumbs');
                    expect(breadcrumbHost(src)).not.toContain('BreadcrumbJsonLd');
                    expect(src).not.toContain('BreadcrumbJsonLd');
                });

                if (page.extras?.includes('FAQPageJsonLd')) {
                    it('imports FAQPageJsonLd for conditional emission', () => {
                        expect(src).toContain(
                            "import FAQPageJsonLd from '@/components/seo/FAQPageJsonLd.astro'"
                        );
                    });

                    it('renders FAQPageJsonLd when faqSections has items', () => {
                        // Conditional emission pattern: faqSections.length > 0
                        expect(src).toMatch(/faqSections\.length\s*>\s*0[\s\S]*?<FAQPageJsonLd/);
                        expect(matchesFaqSlot({ source: src, legal: false })).toBe(true);
                    });
                }
                if (page.name === 'venue detail') {
                    it('passes projected menu presence through hasMenu', () => {
                        expect(src).toContain('buildRestaurantHasMenu({');
                        expect(src).toContain('hasMenu={jsonLdHasMenu}');
                    });
                }
            });
        }
    });

    describe('FAQ-like pages emit FAQPage JSON-LD', () => {
        it.each([
            { legal: true, wrongSlot: 'head-extra' },
            { legal: false, wrongSlot: 'head' }
        ])('rejects $wrongSlot when legal is $legal', ({ legal, wrongSlot }) => {
            const source = `<FAQPageJsonLd slot="${wrongSlot}" sections={sections} />`;

            expect(matchesFaqSlot({ source, legal })).toBe(false);
        });

        for (const page of FAQ_PAGES) {
            it(`${page.name} imports + mounts FAQPageJsonLd`, () => {
                const pageSource = readPage(page.file);
                const legal = page.file.startsWith('legal/');
                const src = legal ? readPage('../../layouts/LegalLayout.astro') : pageSource;
                if (legal) expect(pageSource).toMatch(/<LegalLayout\b[^>]*\barticles=\{articles\}/);
                expect(src).toContain(
                    "import FAQPageJsonLd from '@/components/seo/FAQPageJsonLd.astro'"
                );
                expect(matchesFaqSlot({ source: src, legal })).toBe(true);
            });
        }
    });

    describe('Marketing about-style pages emit AboutPage JSON-LD', () => {
        for (const page of ABOUT_PAGES) {
            it(`${page.name} imports + mounts AboutPageJsonLd`, () => {
                const src = readPage(page.file);
                expect(src).toContain(
                    "import AboutPageJsonLd from '@/components/seo/AboutPageJsonLd.astro'"
                );
                expect(src).toMatch(/<AboutPageJsonLd[\s\S]*?slot=["']head-extra["']/);
            });
        }
    });

    describe('Pricing pages emit Offer / PriceSpecification JSON-LD', () => {
        for (const page of PRICING_PAGES) {
            it(`${page.name} imports + mounts PriceSpecificationJsonLd`, () => {
                const src = readPage(page.file);
                expect(src).toContain(
                    "import PriceSpecificationJsonLd from '@/components/seo/PriceSpecificationJsonLd.astro'"
                );
                expect(src).toMatch(/<PriceSpecificationJsonLd[\s\S]*?plans=/);
            });
        }
    });

    describe('Schema.org shape sanity', () => {
        it('LodgingBusinessJsonLd component references schema.org context', () => {
            // The context is owned by the typed component, not the page.
            const componentSrc = readFileSync(
                resolve(__dirname, '../../src/components/seo/LodgingBusinessJsonLd.astro'),
                'utf8'
            );
            expect(componentSrc).toContain("'@context': 'https://schema.org'");
        });

        it('ArticleJsonLd component references schema.org context', () => {
            const componentSrc = readFileSync(
                resolve(__dirname, '../../src/components/seo/ArticleJsonLd.astro'),
                'utf8'
            );
            expect(componentSrc).toContain("'@context': 'https://schema.org'");
        });

        it('EventJsonLd component references schema.org context', () => {
            const componentSrc = readFileSync(
                resolve(__dirname, '../../src/components/seo/EventJsonLd.astro'),
                'utf8'
            );
            expect(componentSrc).toContain("'@context': 'https://schema.org'");
        });

        it('PlaceJsonLd component references schema.org context', () => {
            const componentSrc = readFileSync(
                resolve(__dirname, '../../src/components/seo/PlaceJsonLd.astro'),
                'utf8'
            );
            expect(componentSrc).toContain("'@context': 'https://schema.org'");
        });

        it('VenueJsonLd component references schema.org context', () => {
            // Since HOS-1787 6.1 the component delegates its shape to the pure
            // builder in lib/seo, which owns `@context` and the `@type` lookup.
            const builderSrc = readFileSync(
                resolve(__dirname, '../../src/lib/seo/venue-jsonld.ts'),
                'utf8'
            );
            expect(builderSrc).toContain("'@context': 'https://schema.org'");
        });

        it('TouristAttractionJsonLd component references schema.org context', () => {
            // Since HOS-2579 the component delegates its shape to the pure
            // builder in lib/seo, which owns `@context` and the multi-type.
            const componentSrc = readFileSync(
                resolve(__dirname, '../../src/components/seo/TouristAttractionJsonLd.astro'),
                'utf8'
            );
            const builderSrc = readFileSync(
                resolve(__dirname, '../../src/lib/seo/tourist-attraction-jsonld.ts'),
                'utf8'
            );
            expect(componentSrc).toContain('buildTouristAttractionJsonLd(Astro.props)');
            expect(builderSrc).toContain("'@context': 'https://schema.org'");
        });

        it('event detail maps cancelled → EventCancelled', () => {
            // EventStatus mapping lives in toEventDetailProps() in transforms.ts;
            // the page reads eventStatus from the transform result.
            const transforms = readFileSync(TRANSFORMS_FILE, 'utf8');
            expect(transforms).toContain("'EventCancelled'");
        });

        it('event detail maps rescheduled → EventRescheduled', () => {
            // EventStatus mapping lives in toEventDetailProps() in transforms.ts;
            // the page reads eventStatus from the transform result.
            const transforms = readFileSync(TRANSFORMS_FILE, 'utf8');
            expect(transforms).toContain("'EventRescheduled'");
        });

        it('event detail defaults to EventScheduled', () => {
            // EventStatus mapping lives in toEventDetailProps() in transforms.ts;
            // the page reads eventStatus from the transform result.
            const transforms = readFileSync(TRANSFORMS_FILE, 'utf8');
            expect(transforms).toContain("'EventScheduled'");
        });

        it('post detail: ArticleJsonLd component emits a publisher Organization', () => {
            // After SPEC-157 REQ-7, publisher is owned by ArticleJsonLd — not the page.
            const componentSrc = readFileSync(
                resolve(__dirname, '../../src/components/seo/ArticleJsonLd.astro'),
                'utf8'
            );
            expect(componentSrc).toContain('...buildArticleLinks({ url, author, inLanguage })');
            expect(buildOutputFixtures().article.publisher['@type']).toBe('Organization');
        });

        it('destination detail: PlaceJsonLd component emits geo coordinates conditionally', () => {
            // After SPEC-157 REQ-7, geo is owned by PlaceJsonLd — not the page.
            const componentSrc = readFileSync(
                resolve(__dirname, '../../src/components/seo/PlaceJsonLd.astro'),
                'utf8'
            );
            // Accept either inline object literal `geo: {` or assignment `structuredData.geo = {`
            expect(componentSrc).toMatch(
                /(?:geo:\s*\{|structuredData\.geo\s*=\s*\{)[\s\S]*?'@type':\s*'GeoCoordinates'/
            );
        });
    });
});

/**
 * Depth of each `slot="head-extra"` contributor in a page's template, where
 * depth 0 means "a plain sibling" and depth > 0 means "nested inside a `{…}`
 * expression". Braces balance out for ordinary attributes (`items={x}`),
 * template literals and `{/* … *\/}` comments, so an unclosed brace is a real
 * expression wrapper.
 */
function headExtraContributorDepths(src: string): number[] {
    // Skip the frontmatter — only the template region can contribute to a slot.
    const templateStart = src.match(/^---\s*$[\s\S]*?^---\s*$/m)?.[0].length ?? 0;
    const template = src.slice(templateStart);

    const depths: number[] = [];
    let depth = 0;
    for (let i = 0; i < template.length; i++) {
        const ch = template[i];
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        else if (template.startsWith('slot="head-extra"', i)) {
            depths.push(depth);
        }
    }
    return depths;
}

describe('named-slot contributor ordering', () => {
    // Regression: `publicaciones/[slug].astro` wrapped its FIRST `head-extra`
    // contributor in a `{cond ? … : …}` ternary. Astro then dropped the plain
    // <BreadcrumbJsonLd/> sibling that followed it, so post detail pages shipped
    // with NO BreadcrumbList for as long as that ternary existed. The coverage
    // suite above did not catch it because it asserts the component appears in
    // the SOURCE, which it always did.

    it('detects the broken shape (guard is not vacuous)', () => {
        const broken = `---
const x = 1;
---
{cond ? (
    <ArticleJsonLd slot="head-extra" a={1} />
) : (
    <ArticleJsonLd slot="head-extra" a={2} />
)}
<BreadcrumbJsonLd slot="head-extra" items={items} />`;

        const depths = headExtraContributorDepths(broken);
        expect(depths).toHaveLength(3);
        // First two are nested in the ternary, the third is a plain sibling.
        expect(depths[0]).toBeGreaterThan(0);
        expect(depths[2]).toBe(0);
    });

    it('accepts the fixed shape', () => {
        const fixed = `---
const x = 1;
---
<ArticleJsonLd slot="head-extra" a={1} />
<BreadcrumbJsonLd slot="head-extra" items={items} />
{faq.length > 0 && <FAQPageJsonLd slot="head-extra" sections={faq} />}`;

        const depths = headExtraContributorDepths(fixed);
        expect(depths[0]).toBe(0);
        expect(depths[1]).toBe(0);
        // A trailing expression-wrapped contributor is fine: nothing follows it.
        expect(depths[2]).toBeGreaterThan(0);
    });

    for (const page of DETAIL_PAGES) {
        it(`${page.name}: no plain head-extra contributor follows an expression-wrapped one`, () => {
            const depths = headExtraContributorDepths(readPage(page.file));
            expect(depths.length).toBeGreaterThan(0);

            const firstNestedAt = depths.findIndex((d) => d > 0);
            if (firstNestedAt === -1) return;

            // Everything after the first nested contributor must also be nested,
            // otherwise Astro silently drops it.
            const after = depths.slice(firstNestedAt + 1);
            expect(after.filter((d) => d === 0)).toEqual([]);
        });
    }
});
