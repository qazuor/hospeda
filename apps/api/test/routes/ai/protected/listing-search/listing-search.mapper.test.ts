/**
 * Unit tests for the listing AI search mapping (HOS-3049): model answer →
 * validated slots → catalog / city resolution → params of the vertical's real
 * public list schema. No DB, no LLM: the catalog rows and the resolved
 * destination are inputs.
 */

import { ExperienceSearchHttpSchema, VenueSearchHttpSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { ListingCatalog } from '../../../../../src/routes/ai/protected/listing-search/listing-search.catalog';
import {
    foldIntoQuery,
    resolveListingTurn,
    validateListingParams
} from '../../../../../src/routes/ai/protected/listing-search/listing-search.mapper';
import {
    buildListingModelOutputSchema,
    normalizeListingModelOutput
} from '../../../../../src/routes/ai/protected/listing-search/listing-search.model-output';
import { buildListingExtractionSystemPrompt } from '../../../../../src/routes/ai/protected/listing-search/listing-search.prompt';
import { LISTING_SEARCH_VERTICALS } from '../../../../../src/routes/ai/protected/listing-search/listing-search.registry';

const DESTINATION_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const WIFI_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VEGAN_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const CATALOG: ListingCatalog = {
    amenities: [{ id: WIFI_ID, slug: 'wifi' }],
    features: [{ id: VEGAN_ID, slug: 'vegan_options' }]
};

/** Runs the pure half of the pipeline for one vertical. */
function run(input: {
    readonly vertical: 'venue' | 'experience';
    readonly entities: Record<string, unknown>;
    readonly destinationId?: string;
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
        destinationId: input.destinationId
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

    it('appends an invented slug to the user q instead of dropping it', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'venue',
            entities: { q: 'pizza', featureSlugs: ['pet_spa'] }
        });

        // Assert
        expect(turn.params).toEqual({ q: 'pizza pet spa' });
        expect(turn.degradedTerms).toEqual(['pet spa']);
        expect(turn.omittedTerms).toEqual([]);
    });

    it('keeps an unresolved city next to the user q (q + city)', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'venue',
            entities: { q: 'música en vivo', city: 'Villa Imaginaria' }
        });

        // Assert
        expect(turn.params).toEqual({ q: 'música en vivo Villa Imaginaria' });
        expect(turn.intent).toEqual({ q: 'música en vivo Villa Imaginaria' });
    });

    it('keeps every unknown slug, not just the first', () => {
        // Arrange / Act
        const turn = run({
            vertical: 'venue',
            entities: { amenitySlugs: ['karaoke'], featureSlugs: ['menu_sin_sal', 'wifi_6'] }
        });

        // Assert
        expect(turn.params).toEqual({ q: 'karaoke menu sin sal wifi 6' });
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
            q: 'ASADOR karaoke Atlantis'
        });
        expect(turn.intent.amenitySlugs).toEqual(['wifi']);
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

describe('foldIntoQuery length policy', () => {
    it('never cuts the model q and skips duplicates case-insensitively', () => {
        // Arrange / Act
        const out = foldIntoQuery({ q: 'Bar  en Colón', terms: ['colón', 'tragos'] });

        // Assert
        expect(out).toEqual({ q: 'Bar en Colón tragos', omitted: [] });
    });

    it('leaves out WHOLE a term that would pass 100 chars, and keeps a later short one', () => {
        // Arrange
        const q = 'a'.repeat(90);

        // Act
        const out = foldIntoQuery({ q, terms: ['demasiado largo', 'sí'] });

        // Assert
        expect(out.q).toBe(`${q} sí`);
        expect(out.q?.length).toBeLessThanOrEqual(100);
        expect(out.omitted).toEqual(['demasiado largo']);
    });

    it('cuts a single over-long term only when nothing else would be searched', () => {
        // Arrange / Act
        const out = foldIntoQuery({ q: undefined, terms: ['x'.repeat(130)] });

        // Assert
        expect(out.q).toBe('x'.repeat(100));
    });

    it('is undefined when there is nothing to search', () => {
        // Arrange / Act / Assert
        expect(foldIntoQuery({ q: undefined, terms: ['  '] })).toEqual({
            q: undefined,
            omitted: []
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
        const prompt = buildListingExtractionSystemPrompt({
            definition: LISTING_SEARCH_VERTICALS.venue
        });

        // Assert
        expect(prompt).toMatch(/PARRILLA: [^\n]*asado/);
        expect(prompt).not.toContain('accommodationType');
    });
});
