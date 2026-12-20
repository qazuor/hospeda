/**
 * @file seo-i18n-resolution.test.ts
 * @description Per-locale SEO overrides on public detail pages (HOS-3170).
 *
 * The rule under test, for destinations, events and posts:
 * - es reads the Spanish `seo` override exactly as before;
 * - en/pt read their own `seoI18n` entry;
 * - en/pt WITHOUT their own entry fall back to the copy generated in that
 *   locale, and never show the Spanish override.
 */
import { describe, expect, it } from 'vitest';
import { pickLocalizedSeo, resolveSeoOverride } from '@/lib/seo';
import {
    buildDestinationDetailMetadata,
    buildEventDetailMetadata
} from '@/lib/seo/detail-metadata';

const SPANISH = {
    title: 'Colón, Entre Ríos: termas y playas de río',
    description:
        'Descubrí Colón, sobre el río Uruguay: termas, playas de río, el Parque Nacional El Palmar y alojamientos.'
} as const;
const ENGLISH = {
    title: 'Colón, Entre Ríos: hot springs and river beaches',
    description:
        'Discover Colón on the Uruguay River: hot springs, river beaches, El Palmar National Park and places to stay.'
} as const;
const PORTUGUESE = {
    title: 'Colón, Entre Ríos: termas e praias de rio',
    description:
        'Conheça Colón, às margens do rio Uruguai: termas, praias de rio, o Parque Nacional El Palmar e hospedagem.'
} as const;

const destination = {
    name: 'Colón',
    province: 'Entre Ríos',
    seo: SPANISH,
    seoI18n: { en: ENGLISH, pt: PORTUGUESE }
} as const;

const event = {
    name: 'Fiesta del Río',
    city: 'Colón',
    startDate: '2027-02-14T00:00:00Z',
    endDate: '2027-02-16T00:00:00Z',
    isAllDay: true,
    isPast: false,
    seo: SPANISH,
    seoI18n: { en: ENGLISH, pt: PORTUGUESE }
} as const;

describe('resolveSeoOverride', () => {
    it('should read `seo` for Spanish and ignore seoI18n', () => {
        expect(
            resolveSeoOverride({ locale: 'es', seo: SPANISH, seoI18n: { en: ENGLISH } })
        ).toEqual(SPANISH);
    });

    it.each([
        ['en', ENGLISH],
        ['pt', PORTUGUESE]
    ] as const)('should read the %s entry of seoI18n', (locale, expected) => {
        expect(resolveSeoOverride({ locale, seo: SPANISH, seoI18n: destination.seoI18n })).toEqual(
            expected
        );
    });

    it.each([
        ['no seoI18n at all', undefined],
        ['seoI18n null', null],
        ['an empty locale entry', { pt: { title: '', description: '  ' } }],
        ['only the other locale', { en: ENGLISH }]
    ] as const)('should never return the Spanish override on pt with %s', (_case, seoI18n) => {
        expect(resolveSeoOverride({ locale: 'pt', seo: SPANISH, seoI18n })).toEqual({});
    });
});

describe('pickLocalizedSeo with a translated override', () => {
    it('should use the localized override on en/pt', () => {
        expect(
            pickLocalizedSeo({
                stored: SPANISH.title,
                localizedStored: ENGLISH.title,
                fallback: 'Colón',
                locale: 'en'
            })
        ).toBe(ENGLISH.title);
    });

    it('should fall back to the localized fallback, never to Spanish, without an override', () => {
        expect(
            pickLocalizedSeo({
                stored: SPANISH.title,
                localizedStored: undefined,
                fallback: 'Colón (pt)',
                locale: 'pt'
            })
        ).toBe('Colón (pt)');
    });

    it('should keep Spanish unchanged and ignore the localized override', () => {
        expect(
            pickLocalizedSeo({
                stored: SPANISH.title,
                localizedStored: ENGLISH.title,
                fallback: 'Colón',
                locale: 'es'
            })
        ).toBe(SPANISH.title);
    });
});

describe('destination detail metadata', () => {
    it.each([
        ['en', ENGLISH],
        ['pt', PORTUGUESE]
    ] as const)('should show the %s override when it exists', (locale, expected) => {
        // Act
        const metadata = buildDestinationDetailMetadata({ ...destination, locale });

        // Assert
        expect(metadata).toEqual({
            title: `${expected.title} | Hospeda`,
            description: expected.description
        });
    });

    it.each([
        ['en', 'Colón, Entre Ríos: things to do and where to stay'],
        ['pt', 'Colón, Entre Ríos: o que fazer e onde ficar']
    ] as const)('should generate the %s title without an override, never Spanish', (locale, title) => {
        // Arrange: only Spanish has an override.
        const input = { ...destination, locale, seoI18n: null };

        // Act
        const metadata = buildDestinationDetailMetadata(input);

        // Assert
        expect(metadata.title).toBe(title);
        expect(metadata.title).not.toContain(SPANISH.title);
        expect(metadata.description).not.toBe(SPANISH.description);
    });

    it('should keep Spanish reading `seo` exactly as before', () => {
        expect(buildDestinationDetailMetadata({ ...destination, locale: 'es' })).toEqual({
            title: `${SPANISH.title} | Hospeda`,
            description: SPANISH.description
        });
    });

    it('should use a translated description while generating a missing translated title', () => {
        // Arrange: pt only overrides the description.
        const input = {
            ...destination,
            locale: 'pt',
            seoI18n: { pt: { description: PORTUGUESE.description } }
        } as const;

        // Act
        const metadata = buildDestinationDetailMetadata(input);

        // Assert
        expect(metadata).toEqual({
            title: 'Colón, Entre Ríos: o que fazer e onde ficar',
            description: PORTUGUESE.description
        });
    });
});

describe('event detail metadata', () => {
    it('should show the en override when it exists', () => {
        expect(buildEventDetailMetadata({ ...event, locale: 'en' })).toEqual({
            title: `${ENGLISH.title} | Hospeda`,
            description: ENGLISH.description
        });
    });

    it('should never show the Spanish override on pt without a pt override', () => {
        // Arrange
        const input = { ...event, locale: 'pt', seoI18n: { en: ENGLISH } } as const;

        // Act
        const metadata = buildEventDetailMetadata(input);

        // Assert
        expect(metadata.title).not.toContain(SPANISH.title);
        expect(metadata.title).not.toContain(ENGLISH.title);
        expect(metadata.description).not.toBe(SPANISH.description);
        expect(metadata.title).toContain('Fiesta del Río 2027');
    });

    it('should keep Spanish reading `seo` exactly as before', () => {
        expect(buildEventDetailMetadata({ ...event, locale: 'es' })).toEqual({
            title: `${SPANISH.title} | Hospeda`,
            description: SPANISH.description
        });
    });
});
