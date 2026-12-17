/**
 * @file translation-predicate-parity.test.ts
 * @description HOS-3081 cross-check: the sitemap, the hreflang cluster and the
 * detail page decide "translated" with the SAME predicate, so the sitemap never
 * lists an /en/ or /pt/ URL the page serves `noindex`, and no translated page
 * declares an untranslated sibling as its alternate.
 *
 * The sitemap is exercised for real (GET handler with a URL-routed fetch stub);
 * the page decision is `resolveEntityTranslationSeo` (what every detail page
 * feeds `DetailLayout`) and the hreflang is `resolveHreflangCluster` (what
 * `SEOHead` renders). The page wiring itself is source-asserted at the end.
 *
 * Destinations also carry the thin-content `noindex` (HOS-1386): the sitemap
 * drops a thin destination, the page passes `noindex={isThinContent}` and the
 * head must then announce no hreflang either.
 *
 * Both sides read the same fixture object here, so this file cannot see a list
 * payload that omits a field the detail carries. The last block pins that at
 * the schema level: every list schema the sitemap reads exposes the
 * translatable fields its detail schema exposes.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    AccommodationPublicSchema,
    ExperiencePublicListItemSchema,
    ExperiencePublicSchema,
    VenuePublicListItemSchema,
    VenuePublicSchema
} from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_LOCALES } from '../../src/lib/i18n';
import { resolveHreflangCluster } from '../../src/lib/seo/hreflang-cluster';
import { destinationListItemCounts, isThinDestination } from '../../src/lib/seo/thin-destination';
import {
    resolveEntityTranslationSeo,
    type TranslatableEntityKind
} from '../../src/lib/seo/translation-indexability';
import * as sitemap from '../../src/pages/sitemap-dynamic.xml.js';
import {
    ACCOMMODATION_HALF,
    ACCOMMODATION_RICH_ES_ONLY,
    ACCOMMODATION_TRANSLATED,
    ACCOMMODATION_UNTRANSLATED,
    DESTINATION_HALF,
    DESTINATION_THIN,
    DESTINATION_TRANSLATED,
    DESTINATION_UNTRANSLATED,
    EVENT_HALF,
    EVENT_TRANSLATED,
    EVENT_UNTRANSLATED,
    EXPERIENCE_RICH_ES_ONLY,
    EXPERIENCE_TRANSLATED,
    POST_HALF,
    POST_TRANSLATED,
    POST_UNTRANSLATED,
    VENUE_ENTRY_NOTE_ES_ONLY,
    VENUE_TRANSLATED
} from '../fixtures/translation-payloads';

vi.mock('../../src/lib/env', () => ({
    isLoggingEnabled: () => false,
    getApiUrl: vi.fn(() => 'http://api.test'),
    getSiteUrl: vi.fn(() => 'https://hospeda.test')
}));
vi.mock('../../src/lib/events/annual-agenda', () => ({
    discoverAgendaYears: async () => ({ years: [], degraded: false })
}));

const SITE = 'https://hospeda.test';

interface Case {
    readonly kind: TranslatableEntityKind;
    readonly segment: string;
    readonly entity: { readonly slug: string };
}

const CASES: readonly Case[] = [
    { kind: 'accommodation', segment: 'alojamientos', entity: ACCOMMODATION_TRANSLATED },
    { kind: 'accommodation', segment: 'alojamientos', entity: ACCOMMODATION_HALF },
    { kind: 'accommodation', segment: 'alojamientos', entity: ACCOMMODATION_UNTRANSLATED },
    { kind: 'accommodation', segment: 'alojamientos', entity: ACCOMMODATION_RICH_ES_ONLY },
    { kind: 'destination', segment: 'destinos', entity: DESTINATION_TRANSLATED },
    { kind: 'destination', segment: 'destinos', entity: DESTINATION_HALF },
    { kind: 'destination', segment: 'destinos', entity: DESTINATION_UNTRANSLATED },
    { kind: 'destination', segment: 'destinos', entity: DESTINATION_THIN },
    { kind: 'event', segment: 'eventos', entity: EVENT_TRANSLATED },
    { kind: 'event', segment: 'eventos', entity: EVENT_HALF },
    { kind: 'event', segment: 'eventos', entity: EVENT_UNTRANSLATED },
    { kind: 'venue', segment: 'comer-y-salir', entity: VENUE_TRANSLATED },
    { kind: 'venue', segment: 'comer-y-salir', entity: VENUE_ENTRY_NOTE_ES_ONLY },
    { kind: 'experience', segment: 'experiencias', entity: EXPERIENCE_TRANSLATED },
    { kind: 'experience', segment: 'experiencias', entity: EXPERIENCE_RICH_ES_ONLY },
    { kind: 'post', segment: 'publicaciones', entity: POST_TRANSLATED },
    { kind: 'post', segment: 'publicaciones', entity: POST_HALF },
    { kind: 'post', segment: 'publicaciones', entity: POST_UNTRANSLATED }
];

/** API list path each kind is fetched from by the sitemap. */
const LIST_PATH: Record<string, TranslatableEntityKind> = {
    '/api/v1/public/accommodations': 'accommodation',
    '/api/v1/public/destinations': 'destination',
    '/api/v1/public/events': 'event',
    '/api/v1/public/posts': 'post',
    '/api/v1/public/venues': 'venue',
    '/api/v1/public/experiences': 'experience'
};

/** The page's own `noindex` (only destinations have one: thin content, HOS-1386). */
function pageOwnNoindex(c: Case): boolean {
    return c.kind === 'destination' && isThinDestination(destinationListItemCounts(c.entity));
}

function listResponse(items: readonly unknown[]): Response {
    return new Response(
        JSON.stringify({
            success: true,
            data: {
                items,
                pagination: {
                    page: 1,
                    pageSize: 100,
                    total: items.length,
                    totalPages: items.length ? 1 : 0
                }
            }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
}

/** `<url>` blocks of the sitemap keyed by their `<loc>`. */
function parseUrlBlocks(xml: string): Map<string, string> {
    const blocks = new Map<string, string>();
    for (const match of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
        const body = match[1] ?? '';
        const loc = /<loc>([^<]+)<\/loc>/.exec(body)?.[1];
        if (loc) blocks.set(loc, body);
    }
    return blocks;
}

describe('sitemap, hreflang and page share the translation predicate (HOS-3081)', () => {
    let blocks: Map<string, string>;

    beforeEach(async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: string | URL) => {
                const url = new URL(String(input));
                const kind = LIST_PATH[url.pathname];
                const items = kind ? CASES.filter((c) => c.kind === kind).map((c) => c.entity) : [];
                return listResponse(items);
            })
        );
        const response = await (sitemap.GET as () => Promise<Response>)();
        blocks = parseUrlBlocks(await response.text());
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each(CASES)('$kind $entity.slug: sitemap locales = page-indexable locales', (c) => {
        const path = `/${c.segment}/${c.entity.slug}/`;
        for (const locale of SUPPORTED_LOCALES) {
            // Page decision for this locale variant.
            const page = resolveEntityTranslationSeo({ entity: c.entity, locale, kind: c.kind });
            const cluster = resolveHreflangCluster({
                canonical: `${SITE}/${locale}${path}`,
                locale,
                translatedLocales: page.translatedLocales,
                noindex: pageOwnNoindex(c)
            });
            const listed = blocks.has(`${SITE}/${locale}${path}`);

            // The sitemap lists a locale URL exactly when the page is indexable there.
            expect(listed).toBe(!cluster.noindex);
            expect(listed).toBe(page.isTranslated && !pageOwnNoindex(c));
        }
    });

    it.each(CASES)('$kind $entity.slug: sitemap alternates = SEOHead hreflang', (c) => {
        const path = `/${c.segment}/${c.entity.slug}/`;
        const es = resolveEntityTranslationSeo({ entity: c.entity, locale: 'es', kind: c.kind });
        const cluster = resolveHreflangCluster({
            canonical: `${SITE}/es${path}`,
            locale: 'es',
            translatedLocales: es.translatedLocales,
            noindex: pageOwnNoindex(c)
        });
        const block = blocks.get(`${SITE}/es${path}`) ?? '';
        const sitemapHreflangs = [...block.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map(
            (m) => `${m[1]} ${m[2]}`
        );
        // The sitemap carries the generic + x-default tags; SEOHead adds the
        // regional variants on top. Both must agree on the generic set.
        const headGeneric = cluster.alternates
            .filter((a) => !/^[a-z]{2}-[A-Z]{2}$/.test(a.hreflang))
            .map((a) => `${a.hreflang} ${a.href}`);
        expect(sitemapHreflangs).toEqual(headGeneric);
    });

    it('a thin destination is out of the sitemap and its head announces no hreflang', () => {
        // Arrange: fully translated, but with nothing to list.
        const path = `/destinos/${DESTINATION_THIN.slug}/`;
        const es = resolveEntityTranslationSeo({
            entity: DESTINATION_THIN,
            locale: 'es',
            kind: 'destination'
        });

        // Act
        const cluster = resolveHreflangCluster({
            canonical: `${SITE}/es${path}`,
            locale: 'es',
            translatedLocales: es.translatedLocales,
            noindex: true
        });

        // Assert
        expect(es.translatedLocales).toEqual(['es', 'en', 'pt']);
        for (const locale of SUPPORTED_LOCALES) {
            expect(blocks.has(`${SITE}/${locale}${path}`)).toBe(false);
        }
        expect(cluster.alternates).toEqual([]);
    });
});

describe('list schemas expose the translatable fields their detail schema does', () => {
    const PREDICATE_KEYS = [
        'nameI18n',
        'summaryI18n',
        'descriptionI18n',
        'richDescription',
        'richDescriptionI18n',
        'entryNoteI18n'
    ] as const;

    const PAIRS = [
        ['accommodation', AccommodationPublicSchema.shape, AccommodationPublicSchema.shape],
        ['venue', VenuePublicListItemSchema.shape, VenuePublicSchema.shape],
        ['experience', ExperiencePublicListItemSchema.shape, ExperiencePublicSchema.shape]
    ] as const;

    it.each(PAIRS)('%s', (_kind, listShape, detailShape) => {
        for (const key of PREDICATE_KEYS) {
            expect(key in listShape).toBe(key in detailShape);
        }
    });

    it('the venue entry note and the rich descriptions are public in both', () => {
        expect('entryNoteI18n' in VenuePublicListItemSchema.shape).toBe(true);
        expect('richDescription' in ExperiencePublicListItemSchema.shape).toBe(true);
        expect('richDescription' in VenuePublicListItemSchema.shape).toBe(true);
        expect('richDescriptionI18n' in AccommodationPublicSchema.shape).toBe(true);
    });
});

describe('every entity detail page feeds the predicate to DetailLayout', () => {
    const PAGES: ReadonlyArray<readonly [string, TranslatableEntityKind]> = [
        ['alojamientos/[slug].astro', 'accommodation'],
        ['destinos/[...path].astro', 'destination'],
        ['eventos/[slug].astro', 'event'],
        ['publicaciones/[slug].astro', 'post'],
        ['comer-y-salir/[slug].astro', 'venue'],
        ['experiencias/[slug].astro', 'experience']
    ];

    it.each(PAGES)('%s', (page, kind) => {
        const src = readFileSync(resolve(__dirname, `../../src/pages/[lang]/${page}`), 'utf8');
        expect(src).toMatch(
            new RegExp(
                `resolveEntityTranslationSeo\\(\\{ entity: \\w+, locale, kind: '${kind}' \\}\\)`
            )
        );
        expect(src).toContain('translation={translation}');
    });

    it('the sitemap passes each kind to the same predicate', () => {
        const src = readFileSync(
            resolve(__dirname, '../../src/lib/seo/entity-sitemaps.ts'),
            'utf8'
        );
        for (const kind of [
            'accommodation',
            'destination',
            'event',
            'post',
            'venue',
            'experience'
        ]) {
            expect(src).toContain(`kind: '${kind}'`);
        }
        expect(src).toContain('resolveTranslatedLocales({ entity: item, kind: entityKind })');
    });
});
