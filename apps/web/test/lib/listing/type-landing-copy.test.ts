import {
    AccommodationTypeEnum,
    EventCategoryEnum,
    ExperienceTypeEnum,
    listPublicBusinessLines
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { SupportedLocale } from '@/lib/i18n';
import { resolveTypeLandingCopy, type TypeLandingVertical } from '@/lib/listing/type-landing-copy';

const types = {
    accommodation: Object.values(AccommodationTypeEnum),
    event: Object.values(EventCategoryEnum),
    venue: listPublicBusinessLines({ vertical: 'venue' }).map(({ value }) => value),
    experience: Object.values(ExperienceTypeEnum)
} satisfies Record<TypeLandingVertical, readonly string[]>;
const locales = ['es', 'en', 'pt'] as const satisfies readonly SupportedLocale[];
const entries = (Object.keys(types) as TypeLandingVertical[]).flatMap((vertical) =>
    types[vertical].flatMap((type) => locales.map((locale) => ({ vertical, type, locale })))
);

describe('type landing copy', () => {
    it.each(entries)('covers $vertical/$type in $locale', (input) => {
        const copy = resolveTypeLandingCopy(input);

        expect(copy).not.toBeNull();
        expect(copy?.intro).toHaveLength(input.vertical === 'experience' ? 0 : 2);
        expect(copy?.tips).toHaveLength(3);
        expect(new Set(copy?.faqs.map(({ question }) => question)).size).toBe(3);
        expect(copy?.faqs.every(({ answer }) => answer.length > 0)).toBe(true);
    });

    it.each(locales)('omits the block for missing copy in %s', (locale) => {
        const copy = resolveTypeLandingCopy({ vertical: 'event', type: 'DOES_NOT_EXIST', locale });

        expect(copy).toBeNull();
    });

    it('ranks destinations by actual counts and names the scope of a complete set', () => {
        const destinations = ['Colón', 'Paraná', ' Paraná ', 'Concordia', 'Paraná'];

        const copy = resolveTypeLandingCopy({
            vertical: 'accommodation',
            type: 'HOTEL',
            locale: 'es',
            total: 5,
            destinations
        });

        expect(copy?.intro[2]).toBe(
            'Resultados en Hospeda: 5. Donde se concentran más fichas: Paraná, Colón y Concordia.'
        );
    });

    it('formats the API total and qualifies places from a partial page', () => {
        const copy = resolveTypeLandingCopy({
            vertical: 'event',
            type: 'MUSIC',
            locale: 'en',
            total: 1234,
            destinations: ['Colón']
        });

        expect(copy?.intro[2]).toBe(
            'Hospeda results: 1,234. Destinations appearing most often on this page include Colón.'
        );
    });

    it('reports the count without guessing missing locations or displaying placeholders', () => {
        const copy = resolveTypeLandingCopy({
            vertical: 'venue',
            type: 'food',
            locale: 'pt',
            total: 2,
            destinations: ['', undefined]
        });

        expect(copy?.intro[2]).toBe(
            'Resultados no Hospeda para esta busca: 2. Confira a localização em cada anúncio.'
        );
    });

    it('keeps the editorial intro without adding a fictitious inventory paragraph', () => {
        const copy = resolveTypeLandingCopy({
            vertical: 'event',
            type: 'MUSIC',
            locale: 'es',
            total: 0
        });

        expect(copy?.intro).toHaveLength(2);
    });
});
