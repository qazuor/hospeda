/**
 * @file seo-description-locale.test.ts
 * @description HOS-3212: on /en/ and /pt/ the meta description is never the
 * Spanish summary. A summary that fell back to Spanish (the page's
 * `blockLang.summary` marker) is ignored, and the description is generated in
 * the page language instead, like the title.
 */
import { describe, expect, it } from 'vitest';
import { resolveSeoDescription } from '@/lib/seo';
import {
    buildDestinationDetailMetadata,
    buildEventDetailMetadata
} from '@/lib/seo/detail-metadata';
import { resolveBlockLangs } from '@/lib/seo/translation-indexability';

const SPANISH_SUMMARY =
    'Capital nacional de la citricultura, con termas, playas sobre el río Uruguay y una costanera ideal para caminar.';

/** Raw destination payload whose summary exists only in Spanish. */
const untranslatedDestination = {
    name: 'Concordia',
    summary: SPANISH_SUMMARY,
    summaryI18n: { es: SPANISH_SUMMARY, en: '', pt: '' }
};

describe('buildDestinationDetailMetadata on a summary that fell back to Spanish', () => {
    it.each(['en', 'pt'] as const)('should not use the Spanish summary on %s', (locale) => {
        // Arrange
        const summaryLang = resolveBlockLangs({ entity: untranslatedDestination, locale }).summary;

        // Act
        const { description } = buildDestinationDetailMetadata({
            locale,
            name: 'Concordia',
            province: 'Entre Ríos',
            summary: SPANISH_SUMMARY,
            summaryLang,
            accommodationsCount: 12
        });

        // Assert
        expect(summaryLang).toBe('es-AR');
        expect(description).not.toContain('citricultura');
        expect(description).toBe(
            locale === 'en'
                ? 'Explore Concordia, Entre Ríos. Find 12 places to stay on Hospeda.'
                : 'Conheça Concordia, Entre Ríos. Encontre 12 hospedagens no Hospeda.'
        );
    });

    it('should keep a summary that is genuinely translated', () => {
        // Arrange
        const summary =
            'Citrus capital with hot springs and riverside beaches on the Uruguay river.';
        const entity = {
            ...untranslatedDestination,
            summaryI18n: { es: 'x', en: summary, pt: '' }
        };

        // Act
        const { description } = buildDestinationDetailMetadata({
            locale: 'en',
            name: 'Concordia',
            province: 'Entre Ríos',
            summary,
            summaryLang: resolveBlockLangs({ entity, locale: 'en' }).summary
        });

        // Assert
        expect(description).toContain('Citrus capital');
    });

    it('should keep the Spanish summary on the Spanish page', () => {
        // Act
        const { description } = buildDestinationDetailMetadata({
            locale: 'es',
            name: 'Concordia',
            province: 'Entre Ríos',
            summary: SPANISH_SUMMARY
        });

        // Assert
        expect(description).toContain('citricultura');
    });
});

describe('buildEventDetailMetadata on a summary that fell back to Spanish', () => {
    it('should not use the Spanish summary on en', () => {
        // Act
        const { description } = buildEventDetailMetadata({
            locale: 'en',
            name: 'River Festival',
            city: 'Colón',
            startDate: '2027-02-14T00:00:00Z',
            endDate: '2027-02-16T00:00:00Z',
            isAllDay: true,
            isPast: false,
            summary:
                'Una fiesta tradicional con música, desfiles y gastronomía sobre la costanera.',
            summaryLang: 'es-AR'
        });

        // Assert
        expect(description).not.toContain('fiesta');
        expect(description).not.toContain('costanera');
    });
});

describe('resolveSeoDescription', () => {
    const base = {
        stored: 'Descripción en español.',
        summary: 'Resumen.',
        generated: 'Generated.'
    };

    it('should prefer the locale override', () => {
        expect(
            resolveSeoDescription({ ...base, locale: 'en', localizedStored: 'English override.' })
        ).toBe('English override.');
    });

    it('should use the summary when it is in the page language', () => {
        expect(resolveSeoDescription({ ...base, locale: 'pt' })).toBe('Resumen.');
    });

    it.each([
        'en',
        'pt'
    ] as const)('should generate the description on %s when the summary is Spanish', (locale) => {
        expect(resolveSeoDescription({ ...base, locale, summaryLang: 'es-AR' })).toBe('Generated.');
    });

    it('should generate the description when there is no summary', () => {
        expect(resolveSeoDescription({ ...base, locale: 'en', summary: '' })).toBe('Generated.');
    });

    it('should never read the Spanish override on en/pt', () => {
        expect(
            resolveSeoDescription({ ...base, locale: 'en', summaryLang: 'es-AR' })
        ).not.toContain('español');
    });

    it('should read the Spanish override then the summary on es', () => {
        expect(resolveSeoDescription({ ...base, locale: 'es' })).toBe('Descripción en español.');
        expect(resolveSeoDescription({ ...base, locale: 'es', stored: null })).toBe('Resumen.');
        expect(resolveSeoDescription({ ...base, locale: 'es', stored: null, summary: '' })).toBe(
            'Generated.'
        );
    });
});
