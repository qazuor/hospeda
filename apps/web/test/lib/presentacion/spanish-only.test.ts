/**
 * @file spanish-only.test.ts
 * @description HOS-3172: the `/presentacion/*` pages exist only in Spanish. An
 * `/en/` or `/pt/` presentation URL resolves to the same path under `/es/`, and
 * the Spanish page announces no hreflang cluster.
 */

import { describe, expect, it } from 'vitest';
import {
    PRESENTATION_TRANSLATED_LOCALES,
    resolveSpanishOnlyPresentationPath
} from '../../../src/lib/presentacion/spanish-only';
import { resolveHreflangCluster } from '../../../src/lib/seo/hreflang-cluster';

describe('resolveSpanishOnlyPresentationPath', () => {
    it.each([
        ['/en/presentacion/', '/es/presentacion/'],
        ['/pt/presentacion/', '/es/presentacion/'],
        ['/en/presentacion/aliados/', '/es/presentacion/aliados/'],
        ['/pt/presentacion/comer-y-salir/', '/es/presentacion/comer-y-salir/']
    ])('moves %s to %s', (path, expected) => {
        // Act
        const result = resolveSpanishOnlyPresentationPath({ path });

        // Assert
        expect(result).toBe(expected);
    });

    it.each([
        '/es/presentacion/',
        '/es/presentacion/aliados/',
        '/en/presentaciones/',
        '/en/presentacionx/',
        '/en/alojamientos/presentacion/',
        '/presentacion/'
    ])('leaves %s alone', (path) => {
        expect(resolveSpanishOnlyPresentationPath({ path })).toBeUndefined();
    });
});

describe('PRESENTATION_TRANSLATED_LOCALES', () => {
    it('is Spanish only', () => {
        expect(PRESENTATION_TRANSLATED_LOCALES).toEqual(['es']);
    });

    it('makes the es page announce no hreflang and keep its es canonical, even without noindex', () => {
        // Arrange
        const canonical = 'https://hospeda.com.ar/es/presentacion/aliados/';

        // Act
        const cluster = resolveHreflangCluster({
            canonical,
            locale: 'es',
            translatedLocales: PRESENTATION_TRANSLATED_LOCALES
        });

        // Assert
        expect(cluster.alternates).toEqual([]);
        expect(cluster.canonical).toBe(canonical);
    });

    it('points an en/pt render (should one ever happen) at the es canonical', () => {
        const cluster = resolveHreflangCluster({
            canonical: 'https://hospeda.com.ar/pt/presentacion/aliados/',
            locale: 'pt',
            translatedLocales: PRESENTATION_TRANSLATED_LOCALES
        });

        expect(cluster.canonical).toBe('https://hospeda.com.ar/es/presentacion/aliados/');
        expect(cluster.noindex).toBe(true);
        expect(cluster.alternates).toEqual([]);
    });
});
