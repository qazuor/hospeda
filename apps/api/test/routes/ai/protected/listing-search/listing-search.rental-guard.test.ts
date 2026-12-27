/**
 * HOS-4510: a rental type only applies when the user asks to rent, and a
 * filtered search carries one broader alternative.
 */
import { ExperienceTypeEnum, VenueTypeEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveListingTurn } from '../../../../../src/routes/ai/protected/listing-search/listing-search.mapper';
import { buildListingSearchPrompt } from '../../../../../src/routes/ai/protected/listing-search/listing-search.prompt';
import { LISTING_SEARCH_VERTICALS } from '../../../../../src/routes/ai/protected/listing-search/listing-search.registry';
import {
    asksToRent,
    pickActivityWord
} from '../../../../../src/routes/ai/protected/listing-search/listing-search.rental-guard';

const DESTINATION_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const EMPTY_CATALOG = { amenities: [], features: [] };

function run(input: {
    readonly query: string;
    readonly intent: Parameters<typeof resolveListingTurn>[0]['intent'];
    readonly vertical?: 'venue' | 'experience';
    readonly carriedType?: string;
    readonly destinationId?: string;
}) {
    return resolveListingTurn({
        definition: LISTING_SEARCH_VERTICALS[input.vertical ?? 'experience'],
        intent: input.intent,
        droppedTerms: [],
        catalog: EMPTY_CATALOG,
        destinationId: input.destinationId,
        userTexts: [input.query],
        carriedType: input.carriedType
    });
}

describe('rent words', () => {
    it.each([
        'alquiler de kayak',
        'quiero alquilar una bici',
        'dónde rentar un auto',
        'kayak rental',
        'rent a car',
        'aluguel de caiaque',
        'onde alugar uma bicicleta',
        'te rento un kayak',
        'rentamos una bici',
        'rentacar en Colón',
        'we hire bikes',
        'hired a car'
    ])('"%s" asks to rent', (text) => {
        expect(asksToRent([text])).toBe(true);
    });

    it.each([
        'kayak al atardecer en el río',
        'paseo en lancha',
        'a current tour',
        ''
    ])('"%s" does not ask to rent', (text) => {
        expect(asksToRent([text])).toBe(false);
    });
});

describe('pickActivityWord', () => {
    it.each([
        ['kayak al atardecer en el río', 'kayak'],
        ['un paseo en lancha por el río', 'lancha'],
        ['alquiler de kayak en Colón', 'kayak'],
        ['quiero salir a comer', undefined],
        ['constructor', 'constructor'],
        ['me gustaría andar en kayak', 'kayak'],
        ['hola, busco kayak', 'kayak'],
        ['estoy buscando un paseo en lancha', 'lancha'],
        ['quería hacer kayak este finde', 'kayak'],
        ['qué puedo hacer', undefined],
        ['somos 4 y queremos kayak', 'kayak'],
        ['can you find me a kayak', 'kayak'],
        ['olá, estou procurando um caiaque para amanhã', 'caiaque'],
        ['dos kayaks', 'kayak']
    ])('"%s" → %s', (text, expected) => {
        expect(pickActivityWord({ userTexts: [text], city: 'Colón' })).toBe(expected);
    });

    it('skips a refinement that names no activity', () => {
        expect(pickActivityWord({ userTexts: ['kayak', 'que tenga wifi'] })).toBe('kayak');
    });

    it('falls back to an earlier message when the last one has no activity word', () => {
        expect(pickActivityWord({ userTexts: ['un kayak', 'en Colón'], city: 'Colón' })).toBe(
            'kayak'
        );
    });
});

describe('rental post-guard', () => {
    it('drops KAYAK_RENTAL for an outing and keeps the activity word as text', () => {
        const turn = run({
            query: 'kayak al atardecer en el río',
            intent: { experienceType: ExperienceTypeEnum.KAYAK_RENTAL }
        });

        expect(turn.params).toEqual({ q: 'kayak' });
        expect(turn.intent).toEqual({ q: 'kayak' });
        expect(turn.droppedRentalType).toBe('KAYAK_RENTAL');
    });

    it('keeps KAYAK_RENTAL when the user asks to rent', () => {
        const turn = run({
            query: 'alquiler de kayak',
            intent: { experienceType: ExperienceTypeEnum.KAYAK_RENTAL }
        });

        expect(turn.params).toEqual({ type: 'KAYAK_RENTAL' });
        expect(turn.droppedRentalType).toBeUndefined();
    });

    it('keeps a rental type applied in an earlier turn', () => {
        const turn = run({
            query: 'en Colón',
            intent: { experienceType: ExperienceTypeEnum.KAYAK_RENTAL },
            carriedType: 'KAYAK_RENTAL'
        });

        expect(turn.params).toEqual({ type: 'KAYAK_RENTAL' });
    });
});

describe('key word sources', () => {
    it.each([
        [ExperienceTypeEnum.KAYAK_RENTAL, 'kayak'],
        [ExperienceTypeEnum.BIKE_RENTAL, 'bici'],
        [ExperienceTypeEnum.CAR_RENTAL, 'auto'],
        [ExperienceTypeEnum.QUAD_RENTAL, 'cuatri']
    ])('a dropped %s gives the word "%s", whatever the chatter', (experienceType, word) => {
        const turn = run({ query: 'me encantaría salir', intent: { experienceType } });

        expect(turn.params).toEqual({ q: word });
    });

    it("takes the model's q over the user's words", () => {
        const turn = run({
            query: 'hola, busco kayak',
            intent: { q: 'kayak', experienceType: ExperienceTypeEnum.EXCURSION }
        });

        expect(turn.broadenedParams).toEqual({ q: 'kayak' });
    });

    it("takes the model's q even when the message says something else first", () => {
        const turn = run({
            query: 'algo distinto, tipo piragua',
            intent: { q: 'canoa', experienceType: ExperienceTypeEnum.EXCURSION }
        });

        expect(turn.broadenedParams).toEqual({ q: 'canoa' });
    });

    it('only the current message can ask to rent', () => {
        const turn = resolveListingTurn({
            definition: LISTING_SEARCH_VERTICALS.experience,
            intent: { experienceType: ExperienceTypeEnum.KAYAK_RENTAL },
            droppedTerms: [],
            catalog: EMPTY_CATALOG,
            destinationId: undefined,
            userTexts: ['alquiler de bicis', 'mejor un paseo en kayak']
        });

        expect(turn.droppedRentalType).toBe(ExperienceTypeEnum.KAYAK_RENTAL);
    });
});

describe('broadened params', () => {
    it('drops the type, keeps the other filters and searches the key word', () => {
        const turn = run({
            query: 'paseo en lancha',
            intent: { experienceType: ExperienceTypeEnum.BOAT_TRIP, city: 'Colón', minRating: 4 },
            destinationId: DESTINATION_ID
        });

        expect(turn.broadenedParams).toEqual({
            destinationId: DESTINATION_ID,
            minRating: 4,
            q: 'lancha'
        });
    });

    it('drops the venue category too', () => {
        const turn = run({
            vertical: 'venue',
            query: 'una parrilla',
            intent: { venueType: VenueTypeEnum.PARRILLA, businessLine: 'food' }
        });

        expect(turn.broadenedParams).toEqual({ q: 'parrilla' });
    });

    it('narrows a phrase query down to its key word', () => {
        const turn = run({
            query: 'kayak al atardecer en el río',
            intent: { q: 'kayak al atardecer en el río' }
        });

        expect(turn.broadenedParams).toEqual({ q: 'kayak' });
    });

    it.each([
        ['nothing broader is possible', 'kayak', { q: 'kayak' }],
        ['the search is not restricted by type or text', 'algo en Colón', { minRating: 4 }],
        ['there is no key word', 'quiero salir', { experienceType: ExperienceTypeEnum.EXCURSION }]
    ])('is absent when %s', (_case, query, intent) => {
        expect(run({ query, intent }).broadenedParams).toBeUndefined();
    });
});

describe('extraction prompt', () => {
    it('states the rental rule for experiences only', () => {
        const build = (vertical: 'venue' | 'experience') =>
            buildListingSearchPrompt({
                catalog: EMPTY_CATALOG,
                currentFilters: undefined,
                history: [],
                message: 'kayak',
                extractionRules: LISTING_SEARCH_VERTICALS[vertical].extractionRules
            });

        expect(build('experience')).toContain('_RENTAL');
        expect(build('experience')).toContain('CURRENT FILTER SET is kept');
        expect(build('venue')).not.toContain('_RENTAL');
    });
});
