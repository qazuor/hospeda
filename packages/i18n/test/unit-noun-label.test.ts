import { describe, expect, it } from 'vitest';
import type { Locale } from '../src/config.shared';
import { unitNounLabel, unitNounWord } from '../src/unit-noun-label';

describe('unitNounLabel', () => {
    it('renders singular and plural for the five nouns in Spanish', () => {
        expect(unitNounLabel({ noun: 'CABIN', count: 1, locale: 'es' })).toBe('1 cabaña');
        expect(unitNounLabel({ noun: 'CABIN', count: 12, locale: 'es' })).toBe('12 cabañas');
        expect(unitNounLabel({ noun: 'APARTMENT', count: 1, locale: 'es' })).toBe('1 departamento');
        expect(unitNounLabel({ noun: 'APARTMENT', count: 3, locale: 'es' })).toBe(
            '3 departamentos'
        );
        expect(unitNounLabel({ noun: 'BUNGALOW', count: 1, locale: 'es' })).toBe('1 bungalow');
        expect(unitNounLabel({ noun: 'HOUSE', count: 2, locale: 'es' })).toBe('2 casas');
        expect(unitNounLabel({ noun: 'ROOM', count: 1, locale: 'es' })).toBe('1 habitación');
        expect(unitNounLabel({ noun: 'ROOM', count: 2, locale: 'es' })).toBe('2 habitaciones');
    });

    it('renders singular and plural for the five nouns in English', () => {
        expect(unitNounLabel({ noun: 'CABIN', count: 1, locale: 'en' })).toBe('1 cabin');
        expect(unitNounLabel({ noun: 'CABIN', count: 12, locale: 'en' })).toBe('12 cabins');
        expect(unitNounLabel({ noun: 'APARTMENT', count: 2, locale: 'en' })).toBe('2 apartments');
        expect(unitNounLabel({ noun: 'BUNGALOW', count: 1, locale: 'en' })).toBe('1 bungalow');
        expect(unitNounLabel({ noun: 'HOUSE', count: 2, locale: 'en' })).toBe('2 houses');
        expect(unitNounLabel({ noun: 'ROOM', count: 1, locale: 'en' })).toBe('1 room');
        expect(unitNounLabel({ noun: 'ROOM', count: 2, locale: 'en' })).toBe('2 rooms');
    });

    it('renders singular and plural for the five nouns in Portuguese', () => {
        expect(unitNounLabel({ noun: 'CABIN', count: 1, locale: 'pt' })).toBe('1 cabana');
        expect(unitNounLabel({ noun: 'CABIN', count: 12, locale: 'pt' })).toBe('12 cabanas');
        expect(unitNounLabel({ noun: 'APARTMENT', count: 2, locale: 'pt' })).toBe('2 apartamentos');
        expect(unitNounLabel({ noun: 'BUNGALOW', count: 1, locale: 'pt' })).toBe('1 bangalô');
        expect(unitNounLabel({ noun: 'BUNGALOW', count: 2, locale: 'pt' })).toBe('2 bangalôs');
        expect(unitNounLabel({ noun: 'HOUSE', count: 2, locale: 'pt' })).toBe('2 casas');
        expect(unitNounLabel({ noun: 'ROOM', count: 1, locale: 'pt' })).toBe('1 quarto');
        expect(unitNounLabel({ noun: 'ROOM', count: 2, locale: 'pt' })).toBe('2 quartos');
    });

    it('renders the plural with a zero count, not the whole-listing phrase', () => {
        expect(unitNounLabel({ noun: 'CABIN', count: 0, locale: 'es' })).toBe('0 cabañas');
        expect(unitNounLabel({ noun: 'ROOM', count: 0, locale: 'en' })).toBe('0 rooms');
        expect(unitNounLabel({ noun: 'BUNGALOW', count: 0, locale: 'pt' })).toBe('0 bangalôs');
    });

    it('renders the whole-listing phrase for every noun in every locale with the agreeing article', () => {
        const wholeListing: Record<'es' | 'en' | 'pt', Record<string, string>> = {
            es: {
                CABIN: 'todas las cabañas',
                APARTMENT: 'todos los departamentos',
                BUNGALOW: 'todos los bungalows',
                HOUSE: 'todas las casas',
                ROOM: 'todas las habitaciones'
            },
            en: {
                CABIN: 'all the cabins',
                APARTMENT: 'all the apartments',
                BUNGALOW: 'all the bungalows',
                HOUSE: 'all the houses',
                ROOM: 'all the rooms'
            },
            pt: {
                CABIN: 'todas as cabanas',
                APARTMENT: 'todos os apartamentos',
                BUNGALOW: 'todos os bangalôs',
                HOUSE: 'todas as casas',
                ROOM: 'todos os quartos'
            }
        };

        for (const locale of ['es', 'en', 'pt'] as const) {
            for (const [noun, expected] of Object.entries(wholeListing[locale])) {
                expect(
                    unitNounLabel({ noun: noun as 'CABIN', count: 'all', locale }),
                    `${locale} ${noun}`
                ).toBe(expected);
            }
        }
    });

    it('falls back to Spanish for an unknown locale', () => {
        expect(unitNounLabel({ noun: 'CABIN', count: 2, locale: 'xx' as Locale })).toBe(
            '2 cabañas'
        );
    });
});

describe('unitNounWord', () => {
    it('returns the bare singular, plural and gender in every locale', () => {
        expect(unitNounWord({ noun: 'CABIN', locale: 'es' })).toEqual({
            singular: 'cabaña',
            plural: 'cabañas',
            gender: 'feminine'
        });
        expect(unitNounWord({ noun: 'APARTMENT', locale: 'es' })).toEqual({
            singular: 'departamento',
            plural: 'departamentos',
            gender: 'masculine'
        });
        expect(unitNounWord({ noun: 'ROOM', locale: 'es' })).toEqual({
            singular: 'habitación',
            plural: 'habitaciones',
            gender: 'feminine'
        });
        expect(unitNounWord({ noun: 'BUNGALOW', locale: 'pt' })).toEqual({
            singular: 'bangalô',
            plural: 'bangalôs',
            gender: 'masculine'
        });
        expect(unitNounWord({ noun: 'ROOM', locale: 'en' })).toEqual({
            singular: 'room',
            plural: 'rooms',
            gender: 'feminine'
        });
    });
});
