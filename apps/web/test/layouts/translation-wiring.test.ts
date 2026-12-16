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

    it('DetailLayout tells BaseLayout which language the content is in', () => {
        expect(read('layouts/DetailLayout.astro')).toContain(
            'contentLocale={translation?.contentLocale}'
        );
    });

    it('BaseLayout marks <main> with the content language and keeps <html lang> on the UI locale', () => {
        const src = read('layouts/BaseLayout.astro');
        expect(src).toContain('<main id="main-content" lang={mainLang}>');
        expect(src).toMatch(
            /contentLocale && contentLocale !== locale \? toRegionalLocaleTag\(\{ locale: contentLocale \}\) : undefined/
        );
        expect(src).toMatch(/<html lang=\{toRegionalLocaleTag\(\{ locale \}\)\}/);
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
