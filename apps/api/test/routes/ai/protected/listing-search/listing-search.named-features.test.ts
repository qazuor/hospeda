/**
 * HOS-3256: a `features` filter exists only when the user named the feature.
 * The model answers are stubbed with what staging produced; no LLM, no DB.
 */

import { ExperienceTypeEnum, VenueTypeEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { ListingCatalog } from '../../../../../src/routes/ai/protected/listing-search/listing-search.catalog';
import { resolveListingTurn } from '../../../../../src/routes/ai/protected/listing-search/listing-search.mapper';
import { splitNamedFeatureSlugs } from '../../../../../src/routes/ai/protected/listing-search/listing-search.named-features';
import { LISTING_SEARCH_VERTICALS } from '../../../../../src/routes/ai/protected/listing-search/listing-search.registry';
import type { ListingSearchVerticalDefinition } from '../../../../../src/routes/ai/protected/listing-search/listing-search.types';

const POOL_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FEATURE_SLUGS = [
    'outdoor_activity',
    'river_access',
    'ideal_for_groups',
    'river_view',
    'vegan_options',
    'craft_beer'
] as const;

const CATALOG: ListingCatalog = {
    amenities: [{ id: POOL_ID, slug: 'pool' }],
    features: FEATURE_SLUGS.map((slug, i) => ({
        id: `dddddddd-dddd-4ddd-8ddd-dddddddddd0${i}`,
        slug
    }))
};

const run = (input: {
    readonly definition: ListingSearchVerticalDefinition;
    readonly query: string;
    readonly intent: Parameters<typeof resolveListingTurn>[0]['intent'];
}) =>
    resolveListingTurn({
        definition: input.definition,
        intent: input.intent,
        droppedTerms: [],
        catalog: CATALOG,
        destinationId: undefined,
        userTexts: [input.query]
    });

const { venue, experience } = LISTING_SEARCH_VERTICALS;

describe('staging queries: no inferred features (HOS-3256)', () => {
    it.each([
        {
            query: 'un paseo en lancha',
            definition: experience,
            intent: {
                experienceType: ExperienceTypeEnum.BOAT_TRIP,
                featureSlugs: ['outdoor_activity']
            },
            params: { type: 'BOAT_TRIP' }
        },
        {
            query: 'kayak al atardecer en el río',
            definition: experience,
            intent: {
                experienceType: ExperienceTypeEnum.KAYAK_RENTAL,
                featureSlugs: ['river_access', 'river_view', 'outdoor_activity']
            },
            // HOS-4510: an outing is not a rental, so the word searches instead.
            params: { q: 'kayak' }
        },
        {
            query: 'algo tranqui para tomar con amigos',
            definition: venue,
            intent: {
                businessLine: 'nightlife',
                featureSlugs: ['ideal_for_groups', 'quiet_zone']
            },
            params: { businessLine: 'nightlife' }
        }
    ] as const)('"$query" keeps type/category and emits no features', (testCase) => {
        // Arrange / Act
        const turn = run({
            definition: testCase.definition,
            query: testCase.query,
            intent: { ...testCase.intent, featureSlugs: [...testCase.intent.featureSlugs] }
        });

        // Assert: neither a filter nor a free-text leftover.
        expect(turn.params).toEqual(testCase.params);
        expect(turn.intent.featureSlugs).toBeUndefined();
        expect(turn.unappliedTerms).toEqual([]);
        expect(turn.inferredFeatureSlugs).toEqual(testCase.intent.featureSlugs);
    });

    it('"un bar con pileta" keeps the pileta filter (an amenity)', () => {
        // Arrange / Act
        const turn = run({
            definition: venue,
            query: 'un bar con pileta',
            intent: { venueType: VenueTypeEnum.BAR, amenitySlugs: ['pool'] }
        });

        // Assert
        expect(turn.params).toEqual({ type: 'BAR', amenities: [POOL_ID] });
    });

    it('keeps the named feature and drops the inferred one', () => {
        // Arrange / Act
        const turn = run({
            definition: venue,
            query: 'un bar con opciones veganas',
            intent: {
                venueType: VenueTypeEnum.BAR,
                featureSlugs: ['vegan_options', 'ideal_for_groups']
            }
        });

        // Assert
        expect(turn.intent.featureSlugs).toEqual(['vegan_options']);
        expect(turn.params.features).toHaveLength(1);
    });
});

describe('splitNamedFeatureSlugs', () => {
    it.each([
        ['craft_beer', 'quiero CERVEZAS ARTESANALES'],
        ['vegan_options', 'soy vegana'],
        ['gluten_free_options', 'algo para celíacos'],
        ['river_view', 'un bar con vista al rio'],
        ['karaoke', 'bar con karaoke'],
        ['family_suitable', 'family-friendly place']
    ])('treats %s as named in "%s"', (slug, query) => {
        // Arrange / Act
        const out = splitNamedFeatureSlugs({ slugs: [slug], userTexts: [query] });

        // Assert
        expect(out).toEqual({ named: [slug], inferred: [] });
    });

    it.each([
        ['craft_beer', 'una cervecería para tomar algo de noche'],
        ['river_view', 'kayak al atardecer en el río'],
        ['dj_sets', 'algo de adjetivos']
    ])('treats %s as inferred in "%s"', (slug, query) => {
        // Arrange / Act
        const out = splitNamedFeatureSlugs({ slugs: [slug], userTexts: [query] });

        // Assert
        expect(out).toEqual({ named: [], inferred: [slug] });
    });

    it.each([
        ['island_setting', 'kayak hasta la Isla del Puerto'],
        ['thermal_waters', 'un paseo cerca de las termas'],
        ['couple_suitable', 'kayak con mi pareja'],
        ['family_suitable', 'un paseo, somos una familia'],
        ['family_suitable', 'un bar familiar']
    ])('a context word does not name %s: "%s"', (slug, query) => {
        // Arrange / Act
        const out = splitNamedFeatureSlugs({ slugs: [slug], userTexts: [query] });

        // Assert
        expect(out).toEqual({ named: [], inferred: [slug] });
    });

    it.each([
        ['island_setting', 'un paseo en las islas'],
        ['thermal_waters', 'un día de aguas termales'],
        ['couple_suitable', 'algo apto para parejas'],
        ['family_suitable', 'un lugar apto para familias'],
        ['family_suitable', 'algo para ir en familia'],
        ['gluten_free_options', 'un bar libre de gluten'],
        ['lactose_free_options', 'soy intolerante a la lactosa'],
        ['lactose_free_options', 'helado sin lactosa']
    ])('an explicit phrase names %s: "%s"', (slug, query) => {
        // Arrange / Act
        const out = splitNamedFeatureSlugs({ slugs: [slug], userTexts: [query] });

        // Assert
        expect(out).toEqual({ named: [slug], inferred: [] });
    });

    it.each([
        [VenueTypeEnum.PARRILLA, 'parrilla_cuisine', 'una parrilla en Colón'],
        [VenueTypeEnum.CERVECERIA, 'craft_beer', 'un lugar de cerveza artesanal'],
        [ExperienceTypeEnum.BIRD_WATCHING, 'birdwatching', 'avistaje de aves'],
        [ExperienceTypeEnum.OUTDOOR_ADVENTURE, 'outdoor_activity', 'aventura al aire libre']
    ])('drops the feature that repeats type %s (%s)', (appliedType, slug, query) => {
        // Arrange / Act: also when an earlier turn had applied it.
        const out = splitNamedFeatureSlugs({
            slugs: [slug],
            userTexts: [query],
            carriedSlugs: [slug],
            appliedType
        });

        // Assert
        expect(out).toEqual({ named: [], inferred: [slug] });
    });

    it('keeps that feature under another type', () => {
        // Arrange / Act
        const out = splitNamedFeatureSlugs({
            slugs: ['craft_beer'],
            userTexts: ['un bar con cerveza artesanal'],
            appliedType: VenueTypeEnum.BAR
        });

        // Assert
        expect(out).toEqual({ named: ['craft_beer'], inferred: [] });
    });

    it('the pipeline passes the applied type to the guard', () => {
        // Arrange / Act
        const turn = run({
            definition: venue,
            query: 'un lugar de cerveza artesanal',
            intent: { venueType: VenueTypeEnum.CERVECERIA, featureSlugs: ['craft_beer'] }
        });

        // Assert
        expect(turn.params).toEqual({ type: VenueTypeEnum.CERVECERIA });
    });

    it.each([
        'constructor',
        'toString',
        '__proto__'
    ])('reads no inherited synonyms for the slug "%s"', (slug) => {
        // Arrange / Act: a message that names none of them.
        const out = splitNamedFeatureSlugs({ slugs: [slug], userTexts: ['un bar'] });

        // Assert
        expect(out).toEqual({ named: [], inferred: [slug] });
    });

    it('keeps a feature named in an earlier message or already applied', () => {
        // Arrange / Act
        const out = splitNamedFeatureSlugs({
            slugs: ['karaoke', 'happy_hour', 'river_view'],
            userTexts: ['bar con karaoke', 'mejor en Colón'],
            carriedSlugs: ['happy_hour']
        });

        // Assert
        expect(out).toEqual({ named: ['karaoke', 'happy_hour'], inferred: ['river_view'] });
    });
});
