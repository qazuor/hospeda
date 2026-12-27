/**
 * Unit tests for the listing AI search mapping (HOS-3049): model answer →
 * validated slots → catalog / city resolution → params of the vertical's real
 * public list schema. No DB, no LLM: the catalog rows and the resolved
 * destination are inputs.
 */

import { DEFAULT_PROMPTS } from '@repo/ai-core';
import {
    AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS,
    AiListingSearchFiltersEventSchema,
    ExperienceSearchHttpSchema,
    VenueSearchHttpSchema
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { ListingCatalog } from '../../../../../src/routes/ai/protected/listing-search/listing-search.catalog';
import {
    pickQuery,
    resolveListingTurn,
    validateListingParams
} from '../../../../../src/routes/ai/protected/listing-search/listing-search.mapper';
import {
    buildListingModelOutputSchema,
    normalizeListingModelOutput
} from '../../../../../src/routes/ai/protected/listing-search/listing-search.model-output';
import { LISTING_SEARCH_VERTICALS } from '../../../../../src/routes/ai/protected/listing-search/listing-search.registry';

const DESTINATION_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const WIFI_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VEGAN_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const CATALOG: ListingCatalog = {
    amenities: [{ id: WIFI_ID, slug: 'wifi' }],
    features: [{ id: VEGAN_ID, slug: 'vegan_options' }]
};

/** A message that names every feature these mapping cases emit. */
const NAMING_QUERY = [
    'opciones veganas',
    'pet spa',
    'menu sin sal',
    'wifi 6',
    'nope',
    ...Array.from({ length: 20 }, (_, i) => `nope ${i}`)
].join(', ');

/** Runs the pure half of the pipeline for one vertical. */
function run(input: {
    readonly vertical: 'venue' | 'experience';
    readonly entities: Record<string, unknown>;
    readonly destinationId?: string;
    readonly query?: string;
}) {
    const definition = LISTING_SEARCH_VERTICALS[input.vertical];
    const normalized = normalizeListingModelOutput({
        value: { confidence: 0.9, entities: input.entities },
        slotKeys: definition.slotKeys
    });
    return resolveListingTurn({
        definition,
        intent: normalized.intent,
        droppedTerms: normalized.droppedTerms,
        catalog: CATALOG,
        destinationId: input.destinationId,
        userTexts: [input.query ?? NAMING_QUERY]
    });
}

describe('venue mapping', () => {
    it('"un bar con wifi y opciones veganas en Colón" → real venue filters', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'venue',
            entities: {
                city: 'Colón',
                venueType: 'BAR',
                amenitySlugs: ['wifi'],
                featureSlugs: ['vegan_options'],
                minRating: 4
            },
            destinationId: DESTINATION_ID
        });

        // Assert
        expect(turn.params).toEqual({
            destinationId: DESTINATION_ID,
            type: 'BAR',
            minRating: 4,
            amenities: [WIFI_ID],
            features: [VEGAN_ID]
        });
        expect(VenueSearchHttpSchema.safeParse(turn.params).success).toBe(true);
        expect(turn.intent.city).toBe('Colón');
    });

    it('emits the business line as a real param', () => {
        // Arrange / Act
        const turn = run({ vertical: 'venue', entities: { businessLine: 'nightlife' } });

        // Assert
        expect(turn.params).toEqual({ businessLine: 'nightlife' });
    });

    it('drops an invalid enum value and degrades it to q', () => {
        // Arrange / Act
        const turn = run({ vertical: 'venue', entities: { venueType: 'ASADOR' } });

        // Assert
        expect(turn.params).toEqual({ q: 'ASADOR' });
        expect(turn.intent).toEqual({ q: 'ASADOR' });
    });

    it('degrades an unresolved city to q and keeps no location filter', () => {
        // Arrange / Act
        const turn = run({ vertical: 'venue', entities: { city: 'Atlantis', venueType: 'CAFE' } });

        // Assert
        expect(turn.params).toEqual({ type: 'CAFE', q: 'Atlantis' });
        expect(turn.intent.city).toBeUndefined();
    });

    it('keeps the user q as the only query and reports the invented slug as unapplied', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'venue',
            entities: { q: 'pizza', featureSlugs: ['pet_spa'] }
        });

        // Assert
        expect(turn.params).toEqual({ q: 'pizza' });
        expect(turn.degradedTerms).toEqual(['pet spa']);
        expect(turn.unappliedTerms).toEqual(['pet spa']);
    });

    it('q + unresolved city: q stays, the city is reported (not dropped silently)', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'venue',
            entities: { q: 'música en vivo', city: 'Villa Imaginaria' }
        });

        // Assert
        expect(turn.params).toEqual({ q: 'música en vivo' });
        expect(turn.intent).toEqual({ q: 'música en vivo' });
        expect(turn.unappliedTerms).toEqual(['Villa Imaginaria']);
    });

    it('several unknown slugs: the first is q, the rest are reported', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'venue',
            entities: { amenitySlugs: ['karaoke'], featureSlugs: ['menu_sin_sal', 'wifi_6'] }
        });

        // Assert
        expect(turn.params).toEqual({ q: 'karaoke' });
        expect(turn.unappliedTerms).toEqual(['menu sin sal', 'wifi 6']);
    });

    it('mixes resolved filters, a dropped enum, an unknown slug and an unresolved city', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'venue',
            entities: {
                venueType: 'ASADOR',
                amenitySlugs: ['wifi', 'karaoke'],
                city: 'Atlantis',
                priceRange: 'BUDGET'
            }
        });

        // Assert
        expect(turn.params).toEqual({
            priceRange: 'BUDGET',
            amenities: [WIFI_ID],
            q: 'ASADOR'
        });
        expect(turn.intent.amenitySlugs).toEqual(['wifi']);
        expect(turn.unappliedTerms).toEqual(['karaoke', 'Atlantis']);
    });

    it('the effective q is ALWAYS one of the candidate terms, never a concatenation', () => {
        // Arrange
        const cases = [
            { entities: { q: 'pizza', featureSlugs: ['pet_spa'], city: 'Atlantis' } },
            { entities: { amenitySlugs: ['karaoke', 'jukebox'], city: 'Atlantis' } },
            { entities: { venueType: 'ASADOR', featureSlugs: ['pet_spa'] } }
        ];

        for (const { entities } of cases) {
            // Act
            const turn = run({ vertical: 'venue', entities });
            const candidates = [(entities as { q?: string }).q, ...turn.degradedTerms].filter(
                (term): term is string => term !== undefined
            );

            // Assert
            expect(candidates).toContain(turn.params.q);
            expect(String(turn.params.q)).not.toContain(' pet spa');
            expect(turn.unappliedTerms).not.toContain(turn.params.q);
        }
    });

    it('never emits an experience slot', () => {
        // Arrange / Act
        const turn = run({ vertical: 'venue', entities: { maxPrice: 5000 } });

        // Assert: neither filtered on nor echoed back as conversation state.
        expect(turn.params).toEqual({});
        expect(turn.intent).toEqual({});
    });
});

describe('experience mapping', () => {
    it('"paseo en lancha hasta 20 mil" → type + maxPrice in centavos', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'experience',
            entities: { experienceType: 'BOAT_TRIP', maxPrice: 20000 }
        });

        // Assert
        expect(turn.params).toEqual({ type: 'BOAT_TRIP', maxPrice: 2000000 });
        expect(ExperienceSearchHttpSchema.safeParse(turn.params).success).toBe(true);
        expect(turn.intent.maxPrice).toBe(20000);
    });

    it('swaps an inverted price range', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'experience',
            entities: { minPrice: 30000, maxPrice: 10000 }
        });

        // Assert
        expect(turn.params).toEqual({ minPrice: 1000000, maxPrice: 3000000 });
    });

    it('drops a negative price (rejected by the slot schema)', () => {
        // Arrange / Act
        const turn = run({ vertical: 'experience', entities: { maxPrice: -5 } });

        // Assert
        expect(turn.params).toEqual({});
    });
});

describe('unapplied terms cap (ronda 4)', () => {
    it('own q + 20 unknown slugs + unknown city: valid event, single q, 20 listed, 1 omitted', () => {
        // Arrange
        const slugs = Array.from({ length: 20 }, (_, i) => `nope_${i}`);

        // Act
        const turn = run({
            vertical: 'venue',
            entities: { q: 'pizza', featureSlugs: slugs, city: 'Villa Imaginaria' }
        });
        const event = AiListingSearchFiltersEventSchema.safeParse({
            vertical: 'venue',
            params: turn.params,
            intent: turn.intent,
            confidence: 0.5,
            unappliedTerms: [...turn.unappliedTerms],
            unappliedTermsOmitted: turn.unappliedTermsOmitted
        });

        // Assert
        expect(event.success).toBe(true);
        expect(turn.params).toEqual({ q: 'pizza' });
        expect(turn.unappliedTerms).toHaveLength(AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS);
        expect(turn.unappliedTerms[0]).toBe('nope 0');
        expect(turn.unappliedTermsOmitted).toBe(1);
        // Nothing lost: listed + omitted = every distinct unmatched term.
        expect(turn.unappliedTerms.length + turn.unappliedTermsOmitted).toBe(21);
    });

    it('reports 0 omitted under the cap', () => {
        // Arrange / Act
        const turn = run({ vertical: 'venue', entities: { q: 'pizza', featureSlugs: ['nope'] } });

        // Assert
        expect(turn.unappliedTermsOmitted).toBe(0);
    });
});

describe('pickQuery', () => {
    it('keeps the model q and reports every other term, deduplicated case-insensitively', () => {
        // Arrange / Act
        const out = pickQuery({ q: 'Bar  en Colón', terms: ['bar en colón', 'tragos', 'Tragos'] });

        // Assert
        expect(out).toEqual({ q: 'Bar en Colón', unapplied: ['tragos'], omitted: 0 });
    });

    it('takes the first non-empty term as q when the model gave none', () => {
        // Arrange / Act
        const out = pickQuery({ q: undefined, terms: ['  ', 'karaoke', 'jukebox'] });

        // Assert
        expect(out).toEqual({ q: 'karaoke', unapplied: ['jukebox'], omitted: 0 });
    });

    it('cuts an over-long single term to 100 chars', () => {
        // Arrange / Act
        const out = pickQuery({ q: undefined, terms: ['x'.repeat(130)] });

        // Assert
        expect(out.q).toBe('x'.repeat(100));
        expect(out.unapplied).toEqual([]);
    });

    it('is undefined when there is nothing to search', () => {
        // Arrange / Act / Assert
        expect(pickQuery({ q: undefined, terms: [] })).toEqual({
            q: undefined,
            unapplied: [],
            omitted: 0
        });
    });
});

describe('param validation against the real list schema', () => {
    it('drops params the venue list endpoint does not have or rejects', () => {
        // Arrange / Act
        const { params, rejected } = validateListingParams({
            definition: LISTING_SEARCH_VERTICALS.venue,
            params: { type: 'BAR', openNow: true, priceRange: 'FREE', amenities: ['not-a-uuid'] }
        });

        // Assert
        expect(params).toEqual({ type: 'BAR' });
        expect(rejected).toEqual(['openNow', 'priceRange', 'amenities']);
    });
});

describe('model-facing schema', () => {
    it('only exposes the vertical slots, each required and nullable', () => {
        // Arrange
        const { schema } = buildListingModelOutputSchema({
            slotKeys: LISTING_SEARCH_VERTICALS.experience.slotKeys
        });

        // Act
        const entities = schema.shape.entities as unknown as { shape: Record<string, unknown> };

        // Assert
        expect(Object.keys(entities.shape).sort()).toEqual(
            [...LISTING_SEARCH_VERTICALS.experience.slotKeys].sort()
        );
        expect(entities.shape).not.toHaveProperty('venueType');
    });

    it('rejects a venue type outside the enum at the model boundary', () => {
        // Arrange
        const { schema } = buildListingModelOutputSchema({
            slotKeys: LISTING_SEARCH_VERTICALS.venue.slotKeys
        });
        const nulls = Object.fromEntries(
            LISTING_SEARCH_VERTICALS.venue.slotKeys.map((key) => [key, null])
        );

        // Act
        const result = schema.safeParse({
            confidence: 0.5,
            entities: { ...nulls, venueType: 'ASADOR' }
        });

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('extraction prompt', () => {
    it('carries the venue glossary so "asado" resolves to PARRILLA', () => {
        // Arrange / Act
        const prompt = DEFAULT_PROMPTS.search_venue;

        // Assert
        expect(prompt).toMatch(/PARRILLA: [^\n]*asado/);
        expect(prompt).not.toContain('accommodationType');
    });
});
