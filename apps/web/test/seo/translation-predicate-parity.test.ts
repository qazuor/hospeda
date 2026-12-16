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
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_LOCALES } from '../../src/lib/i18n';
import { resolveHreflangCluster } from '../../src/lib/seo/hreflang-cluster';
import {
    resolveEntityTranslationSeo,
    type TranslatableEntityKind
} from '../../src/lib/seo/translation-indexability';
import * as sitemap from '../../src/pages/sitemap-dynamic.xml.js';
import {
    ACCOMMODATION_HALF,
    ACCOMMODATION_TRANSLATED,
    DESTINATION_TRANSLATED,
    DESTINATION_UNTRANSLATED,
    EVENT_HALF,
    EVENT_UNTRANSLATED,
    POST_HALF,
    POST_TRANSLATED,
    POST_UNTRANSLATED
} from '../fixtures/translation-payloads';

vi.mock('../../src/lib/env', () => ({
    getApiUrl: vi.fn(() => 'http://api.test'),
    getSiteUrl: vi.fn(() => 'https://hospeda.test')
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
    { kind: 'destination', segment: 'destinos', entity: DESTINATION_TRANSLATED },
    { kind: 'destination', segment: 'destinos', entity: DESTINATION_UNTRANSLATED },
    { kind: 'event', segment: 'eventos', entity: EVENT_HALF },
    { kind: 'event', segment: 'eventos', entity: EVENT_UNTRANSLATED },
    { kind: 'post', segment: 'publicaciones', entity: POST_TRANSLATED },
    { kind: 'post', segment: 'publicaciones', entity: POST_HALF },
    { kind: 'post', segment: 'publicaciones', entity: POST_UNTRANSLATED }
];

/** API list path each kind is fetched from by the sitemap. */
const LIST_PATH: Record<string, TranslatableEntityKind> = {
    '/api/v1/public/accommodations': 'accommodation',
    '/api/v1/public/destinations': 'destination',
    '/api/v1/public/events': 'event',
    '/api/v1/public/posts': 'post'
};

function listResponse(items: readonly unknown[]): Response {
    return new Response(
        JSON.stringify({
            success: true,
            data: { items, pagination: { page: 1, pageSize: 100, total: items.length } }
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
                translatedLocales: page.translatedLocales
            });
            const listed = blocks.has(`${SITE}/${locale}${path}`);

            // The sitemap lists a locale URL exactly when the page is indexable there.
            expect(listed).toBe(!cluster.noindex);
            expect(listed).toBe(page.isTranslated);
        }
    });

    it.each(CASES)('$kind $entity.slug: sitemap alternates = SEOHead hreflang', (c) => {
        const path = `/${c.segment}/${c.entity.slug}/`;
        const es = resolveEntityTranslationSeo({ entity: c.entity, locale: 'es', kind: c.kind });
        const cluster = resolveHreflangCluster({
            canonical: `${SITE}/es${path}`,
            locale: 'es',
            translatedLocales: es.translatedLocales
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
            resolve(__dirname, '../../src/pages/sitemap-dynamic.xml.ts'),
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
            expect(src).toContain(`translationKind: '${kind}'`);
        }
        expect(src).toContain('resolveTranslatedLocales({ entity: item, kind: translationKind })');
    });
});
