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

    it('renders the whole-listing phrase with the article that agrees with the gender', () => {
        expect(unitNounLabel({ noun: 'CABIN', count: 'all', locale: 'es' })).toBe(
            'todas las cabañas'
        );
        expect(unitNounLabel({ noun: 'APARTMENT', count: 'all', locale: 'es' })).toBe(
            'todos los departamentos'
        );
        expect(unitNounLabel({ noun: 'HOUSE', count: 'all', locale: 'es' })).toBe(
            'todas las casas'
        );
        expect(unitNounLabel({ noun: 'ROOM', count: 'all', locale: 'es' })).toBe(
            'todas las habitaciones'
        );

        expect(unitNounLabel({ noun: 'CABIN', count: 'all', locale: 'en' })).toBe('all the cabins');
        expect(unitNounLabel({ noun: 'APARTMENT', count: 'all', locale: 'en' })).toBe(
            'all the apartments'
        );

        expect(unitNounLabel({ noun: 'CABIN', count: 'all', locale: 'pt' })).toBe(
            'todas as cabanas'
        );
        expect(unitNounLabel({ noun: 'ROOM', count: 'all', locale: 'pt' })).toBe(
            'todos os quartos'
        );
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
