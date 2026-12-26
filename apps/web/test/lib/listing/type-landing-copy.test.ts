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

    it('names real destinations from a complete set without claiming a ranking', () => {
        const destinations = ['Colón', 'Paraná', ' Paraná ', 'Concordia', 'Paraná'];

        const copy = resolveTypeLandingCopy({
            vertical: 'accommodation',
            type: 'HOTEL',
            locale: 'es',
            total: 5,
            destinations
        });

        expect(copy?.intro[2]).toBe(
            'Hay 5 opciones publicadas en Hospeda. Podés explorar, por ejemplo, las de estos destinos: Paraná, Colón y Concordia.'
        );
    });

    it('formats the API total without naming places from a partial response', () => {
        const copy = resolveTypeLandingCopy({
            vertical: 'event',
            type: 'MUSIC',
            locale: 'en',
            total: 1234,
            destinations: ['Colón']
        });

        expect(copy?.intro[2]).toBe(
            'There are 1,234 options listed on Hospeda. See what fits your plans.'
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
            'Há 2 opções publicadas na Hospeda. Veja qual combina mais com seus planos.'
        );
    });

    it.each([
        ['es', 'Hay 1 opción publicada en Hospeda. Mirá los detalles para ver si va con tu plan.'],
        ['en', 'There is 1 option listed on Hospeda. Take a look and see if it fits your plans.'],
        [
            'pt',
            'Há 1 opção publicada na Hospeda. Confira os detalhes e veja se combina com seus planos.'
        ]
    ] as const)('uses singular copy in %s', (locale, expected) => {
        const copy = resolveTypeLandingCopy({ vertical: 'venue', type: 'food', locale, total: 1 });

        expect(copy?.intro[2]).toBe(expected);
    });

    it.each([
        [
            'es',
            'Puede ser interno, externo de uso exclusivo o compartido. Preguntalo al anfitrión antes de reservar.'
        ],
        [
            'en',
            'It could be en suite, private but down the hall, or shared. Ask your host before booking.'
        ],
        [
            'pt',
            'Pode ser uma suíte, um banheiro externo exclusivo ou um banheiro compartilhado. Pergunte ao anfitrião antes de reservar.'
        ]
    ] as const)('sends room guests to the host about the bathroom, not to a listing field, in %s (HOS-3150)', (locale, expected) => {
        // Act
        const copy = resolveTypeLandingCopy({ vertical: 'accommodation', type: 'ROOM', locale });

        // Assert
        expect(copy?.faqs[0]?.answer).toBe(expected);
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
