/**
 * @file translation-wiring.test.ts
 * @description Source assertions for the HOS-3081 wiring between the detail
 * layout, `SEOHead` and `BaseLayout` (Astro components cannot be rendered in
 * Vitest; the behaviour itself is unit-tested in
 * `test/lib/seo/hreflang-cluster.test.ts`).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '../../src', path), 'utf8');

describe('HOS-3081 translation wiring', () => {
    it('DetailLayout forwards the translated locales to SEOHead', () => {
        const src = read('layouts/DetailLayout.astro');
        expect(src).toContain('readonly translation?: EntityTranslationSeo;');
        expect(src).toContain('translatedLocales={translation?.translatedLocales}');
    });

    it('<main> carries no lang: half-translated pages keep their UI controls in the page locale', () => {
        // HOS-3081 review: a whole-landmark `lang="es-AR"` labelled the English
        // title, summary and controls of a half-translated post as Spanish.
        // Only the blocks that fall back carry `lang` (`resolveBlockLangs`).
        expect(read('layouts/DetailLayout.astro')).not.toContain('contentLocale=');
        const src = read('layouts/BaseLayout.astro');
        expect(src).toContain('<main id="main-content">');
        expect(src).toMatch(/<html lang=\{toRegionalLocaleTag\(\{ locale \}\)\}/);
    });

    it.each([
        ['components/post/PostDetailHeader.astro', 'lang={titleLang}'],
        ['components/post/PostDetailHeader.astro', 'lang={summaryLang}'],
        ['components/post/PostContent.astro', '<div class="prose" lang={lang}'],
        ['components/listing/header/ListingHeader.astro', 'lang={titleLang}'],
        ['components/event/EventDetailHeader.astro', 'lang={nameLang}'],
        ['components/event/EventDetailHeader.astro', 'lang={summaryLang}'],
        ['components/accommodation/Description.astro', 'lang={blockLang?.summary}'],
        ['components/accommodation/Description.astro', 'lang={blockLang?.body}'],
        ['components/venue/VenueDescription.astro', 'lang={blockLang?.rich}'],
        ['components/venue/VenueDescription.astro', 'lang={blockLang?.body}'],
        ['components/experience/ExperienceDescription.astro', 'lang={blockLang?.rich}'],
        ['components/experience/ExperienceDescription.astro', 'lang={blockLang?.body}'],
        ['components/venue/VenueNightInfo.astro', 'lang={entryNoteLang}'],
        ['components/venue/VenueNightInfo.astro', 'lang={nightInfo.dressCodeNoteLang}'],
        ['components/listing/ListingHouseRules.astro', 'lang={row.noteLang}']
    ])('%s labels its block with %s', (file, attr) => {
        expect(read(file)).toContain(attr);
    });

    it.each([
        [
            'pages/[lang]/alojamientos/[slug].astro',
            'resolveBlockLangs({ entity: rawAccommodation, locale })'
        ],
        ['pages/[lang]/comer-y-salir/[slug].astro', 'resolveBlockLangs({ entity: raw, locale })'],
        ['pages/[lang]/experiencias/[slug].astro', 'resolveBlockLangs({ entity: raw, locale })'],
        ['pages/[lang]/eventos/[slug].astro', 'resolveBlockLangs({ entity: rawEvent, locale })'],
        ['pages/[lang]/destinos/[...path].astro', 'resolveBlockLangs({ entity: dest, locale })']
    ])('%s resolves the block langs from the raw payload', (file, call) => {
        const src = read(file);
        expect(src).toContain(call);
        expect(src).toMatch(/blockLang/);
    });

    it.each([
        'pages/[lang]/alojamientos/[slug].astro',
        'pages/[lang]/comer-y-salir/[slug].astro',
        'pages/[lang]/experiencias/[slug].astro'
    ])('%s hands the <h1> its lang through headerProps', (file) => {
        const src = read(file);
        expect(src).toContain('titleLang: blockLang.headline');
        expect(src).toContain('<ListingHeader {...headerProps} />');
    });

    it('the venue page labels the entry note', () => {
        expect(read('pages/[lang]/comer-y-salir/[slug].astro')).toContain(
            'entryNoteLang: blockLang.entryNote'
        );
    });

    it('SEOHead takes canonical, robots and hreflang from resolveHreflangCluster', () => {
        const src = read('components/seo/SEOHead.astro');
        expect(src).toContain(
            'resolveHreflangCluster({ canonical, locale, translatedLocales, noindex })'
        );
        expect(src).toContain('<link rel="canonical" href={cluster.canonical} />');
        expect(src).toContain('{cluster.noindex');
        expect(src).toContain('<meta property="og:url" content={cluster.canonical} />');
    });
});
