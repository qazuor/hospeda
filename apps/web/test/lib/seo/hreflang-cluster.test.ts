/**
 * @file hreflang-cluster.test.ts
 * @description Tests for `resolveHreflangCluster`, the canonical/robots/hreflang
 * resolution `SEOHead.astro` renders (HOS-3081).
 */

import { describe, expect, it } from 'vitest';
import {
    buildLocaleAlternateUrl,
    resolveHreflangCluster
} from '../../../src/lib/seo/hreflang-cluster';

const EN_URL = 'https://hospeda.com.ar/en/eventos/carnaval/';
const ES_URL = 'https://hospeda.com.ar/es/eventos/carnaval/';
const PT_URL = 'https://hospeda.com.ar/pt/eventos/carnaval/';

describe('buildLocaleAlternateUrl', () => {
    it('swaps the leading locale segment', () => {
        expect(buildLocaleAlternateUrl({ canonical: EN_URL, targetLocale: 'pt' })).toBe(PT_URL);
    });

    it('adds a locale segment when the path has none', () => {
        expect(
            buildLocaleAlternateUrl({ canonical: 'https://hospeda.com.ar/', targetLocale: 'es' })
        ).toBe('https://hospeda.com.ar/es/');
    });
});

describe('resolveHreflangCluster', () => {
    it('defaults to the full cluster (UI-text pages)', () => {
        // Act
        const result = resolveHreflangCluster({ canonical: EN_URL, locale: 'en' });

        // Assert
        expect(result.canonical).toBe(EN_URL);
        expect(result.noindex).toBe(false);
        expect(result.alternates).toEqual([
            { hreflang: 'es', href: ES_URL },
            { hreflang: 'en', href: EN_URL },
            { hreflang: 'pt', href: PT_URL },
            { hreflang: 'es-AR', href: ES_URL },
            { hreflang: 'en-US', href: EN_URL },
            { hreflang: 'pt-BR', href: PT_URL },
            { hreflang: 'x-default', href: ES_URL }
        ]);
    });

    it('untranslated variant: noindex, canonical to es, no hreflang', () => {
        const result = resolveHreflangCluster({
            canonical: EN_URL,
            locale: 'en',
            translatedLocales: ['es']
        });
        expect(result).toEqual({
            canonical: ES_URL,
            noindex: true,
            clusterLocales: [],
            alternates: []
        });
    });

    it('translated page lists only the translated locales (pt left out)', () => {
        const result = resolveHreflangCluster({
            canonical: ES_URL,
            locale: 'es',
            translatedLocales: ['es', 'en']
        });
        expect(result.noindex).toBe(false);
        expect(result.canonical).toBe(ES_URL);
        expect(result.alternates.map((a) => a.hreflang)).toEqual([
            'es',
            'en',
            'es-AR',
            'en-US',
            'x-default'
        ]);
        expect(result.alternates.some((a) => a.href === PT_URL)).toBe(false);
    });

    it('a cluster of one locale declares no alternates', () => {
        const result = resolveHreflangCluster({
            canonical: ES_URL,
            locale: 'es',
            translatedLocales: ['es']
        });
        expect(result.alternates).toEqual([]);
        expect(result.noindex).toBe(false);
        expect(result.canonical).toBe(ES_URL);
    });

    it('keeps the page own noindex decision', () => {
        const result = resolveHreflangCluster({ canonical: ES_URL, locale: 'es', noindex: true });
        expect(result.noindex).toBe(true);
    });

    it('a page noindexed for its own reasons (thin destination) announces no hreflang', () => {
        // Arrange: fully translated, but the page itself is noindex (the sitemap leaves it out).
        const result = resolveHreflangCluster({
            canonical: ES_URL,
            locale: 'es',
            translatedLocales: ['es', 'en', 'pt'],
            noindex: true
        });
        // Assert
        expect(result.alternates).toEqual([]);
        expect(result.clusterLocales).toEqual([]);
        expect(result.canonical).toBe(ES_URL);
    });
});
