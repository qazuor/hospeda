/**
 * HOS-3016: the synonym glossary reaches the extraction prompt and resolves
 * the words users actually type to the right enum value / slug.
 *
 * The model is not called: what the model can get right is bounded by what the
 * prompt tells it, so the tests read the glossary the same way the prompt does
 * ("VALUE: term, term") and assert each real phrase's key word sits under the
 * value the search needs.
 */

import { AccommodationTypeEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildConversationalSearchPrompt } from '../../../../src/routes/ai/protected/search-chat.prompt';
import {
    ACCOMMODATION_TYPE_SYNONYMS,
    buildSearchGlossary,
    getAccommodationTypeTerms
} from '../../../../src/routes/ai/protected/search-glossary';

/** Finds the glossary entry (line "  KEY: a, b, c") a term is listed under. */
function entriesListing(glossary: string, term: string): readonly string[] {
    return glossary
        .split('\n')
        .filter((line) => line.startsWith('  '))
        .filter((line) => {
            const terms = line
                .slice(line.indexOf(':') + 1)
                .split(',')
                .map((t) => t.trim());
            return terms.includes(term);
        })
        .map((line) => line.trim().split(/[ :]/)[0] as string);
}

const PHRASES: ReadonlyArray<{
    readonly phrase: string;
    readonly locale: 'es' | 'en' | 'pt';
    readonly term: string;
    readonly expected: string;
}> = [
    {
        phrase: 'casa quinta en concepcion del uruguay',
        locale: 'es',
        term: 'casa quinta',
        expected: 'COUNTRY_HOUSE'
    },
    { phrase: 'depto para 4', locale: 'es', term: 'depto', expected: 'APARTMENT' },
    { phrase: 'cabaña con pileta', locale: 'es', term: 'cabaña', expected: 'CABIN' },
    { phrase: 'cabaña con pileta', locale: 'es', term: 'pileta', expected: 'pool' },
    {
        phrase: 'quinta con piscina y parrilla',
        locale: 'es',
        term: 'quinta',
        expected: 'COUNTRY_HOUSE'
    },
    { phrase: 'quinta con piscina y parrilla', locale: 'es', term: 'piscina', expected: 'pool' },
    {
        phrase: 'quinta con piscina y parrilla',
        locale: 'es',
        term: 'parrilla',
        expected: 'bbq_grill'
    },
    { phrase: 'house with pool', locale: 'en', term: 'pool', expected: 'pool' },
    { phrase: 'house with pool', locale: 'en', term: 'house', expected: 'HOUSE' },
    { phrase: 'chácara com piscina', locale: 'pt', term: 'chácara', expected: 'COUNTRY_HOUSE' },
    { phrase: 'cochera y wifi', locale: 'es', term: 'cochera', expected: 'parking' },
    {
        phrase: 'aire acondicionado',
        locale: 'es',
        term: 'aire acondicionado',
        expected: 'air_conditioning'
    }
];

describe('buildSearchGlossary', () => {
    const glossary = buildSearchGlossary();

    it.each(PHRASES)('lists "$term" under $expected (from "$phrase")', ({ term, expected }) => {
        expect(entriesListing(glossary, term)).toContain(expected);
    });

    it('never lists casa quinta or quinta under HOUSE', () => {
        expect(entriesListing(glossary, 'casa quinta')).toEqual(['COUNTRY_HOUSE']);
        expect(entriesListing(glossary, 'quinta')).toEqual(['COUNTRY_HOUSE']);
    });

    it('covers every accommodation type, so a new enum value cannot be forgotten', () => {
        for (const type of Object.values(AccommodationTypeEnum)) {
            expect(glossary).toContain(`  ${type}: `);
            expect(ACCOMMODATION_TYPE_SYNONYMS[type]).toBeDefined();
        }
    });

    it('derives the type names from the i18n labels in es, en and pt', () => {
        const terms = getAccommodationTypeTerms({ type: AccommodationTypeEnum.COUNTRY_HOUSE });
        expect(terms).toEqual(expect.arrayContaining(['casa quinta', 'country house', 'chácara']));
    });

    it('still recognizes the pt country-house word typed without its accent (HOS-3081)', () => {
        const terms = getAccommodationTypeTerms({ type: AccommodationTypeEnum.COUNTRY_HOUSE });
        expect(terms).toContain('chacara');
        expect(terms).toContain('chácara');
    });

    it('gives every word a single meaning across accommodation types', () => {
        const seen = new Map<string, AccommodationTypeEnum>();
        for (const type of Object.values(AccommodationTypeEnum)) {
            for (const word of getAccommodationTypeTerms({ type })) {
                const owner = seen.get(word);
                expect(
                    owner === undefined || owner === type,
                    `"${word}" is under ${owner} and ${type}`
                ).toBe(true);
                seen.set(word, type);
            }
        }
    });

    it('maps the pets words to allowsPets and the boolean shortcuts to their slots', () => {
        expect(glossary).toMatch(/Pets \(entities\.allowsPets = true\):.*mascotas.*pet friendly/);
        expect(glossary).toContain('pool [also set hasPool=true]');
        expect(glossary).toContain('parking [also set hasParking=true]');
        expect(glossary).toContain('wifi [also set hasWifi=true]');
    });

    it('carries its own usage instructions so an operator-edited prompt row still gets them', () => {
        expect(glossary).toContain('SYNONYM GLOSSARY');
        expect(glossary).toContain('MOST SPECIFIC');
    });
});

describe('glossary injection into the extraction prompt (HOS-3016)', () => {
    it.each(PHRASES)('puts the glossary and the phrase "$phrase" in the prompt', ({
        phrase,
        locale
    }) => {
        const prompt = buildConversationalSearchPrompt({ history: [], message: phrase, locale });
        expect(prompt).toContain('SYNONYM GLOSSARY');
        expect(prompt).toContain('COUNTRY_HOUSE: ');
        expect(prompt).toContain(`New user message: """${phrase}"""`);
        // The glossary sits before the user message, after the allowlists.
        expect(prompt.indexOf('SYNONYM GLOSSARY')).toBeGreaterThan(
            prompt.indexOf('Allowed amenity slugs')
        );
        expect(prompt.indexOf('SYNONYM GLOSSARY')).toBeLessThan(prompt.indexOf('New user message'));
    });
});
