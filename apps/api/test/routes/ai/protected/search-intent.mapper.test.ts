/**
 * Unit tests for search-intent.mapper.ts (SPEC-199 T-002).
 *
 * Covers 100% of `mapIntentToSearchParams` branches per §8.1 and §8.5 of
 * SPEC-199.  All tests are pure — zero DB, zero AI calls, zero side effects.
 *
 * AAA (Arrange / Act / Assert) pattern is used throughout.
 */

import {
    AccommodationTypeEnum,
    PriceCurrencyEnum,
    SearchIntentEntitiesSchema
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    dropDestinationId,
    dropUnresolvedCatalogSlugs,
    mapIntentToSearchParams,
    sanitizeSearchIntentEntities
} from '../../../../src/routes/ai/protected/search-intent.mapper.js';

// ─── Location priority ────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — location priority', () => {
    it('AC-13: destinationId wins over city and geo when all three present', () => {
        // Arrange
        const entities = {
            destinationId: 'a0000000-0000-4000-8000-000000000001',
            city: 'Buenos Aires',
            latitude: -34.6037,
            longitude: -58.3816,
            radius: 10
        };

        // Act
        const result = mapIntentToSearchParams(entities);

        // Assert
        expect(result.destinationId).toBe('a0000000-0000-4000-8000-000000000001');
        expect(result.q).toBeUndefined();
        expect(result.latitude).toBeUndefined();
        expect(result.longitude).toBeUndefined();
        expect(result.radius).toBeUndefined();
    });

    it('destinationId wins over city alone', () => {
        const entities = {
            destinationId: 'a0000000-0000-4000-8000-000000000002',
            city: 'Córdoba'
        };
        const result = mapIntentToSearchParams(entities);
        expect(result.destinationId).toBe('a0000000-0000-4000-8000-000000000002');
        expect(result.q).toBeUndefined();
    });

    it('destinationId wins over geo coords alone', () => {
        const entities = {
            destinationId: 'a0000000-0000-4000-8000-000000000003',
            latitude: -31.4,
            longitude: -64.2
        };
        const result = mapIntentToSearchParams(entities);
        expect(result.destinationId).toBe('a0000000-0000-4000-8000-000000000003');
        expect(result.latitude).toBeUndefined();
    });

    it('geo coords used when no destinationId but both lat + lng present', () => {
        const entities = {
            latitude: -32.12,
            longitude: -58.45,
            radius: 50
        };
        const result = mapIntentToSearchParams(entities);
        expect(result.latitude).toBe('-32.12');
        expect(result.longitude).toBe('-58.45');
        expect(result.radius).toBe('50');
        expect(result.destinationId).toBeUndefined();
        expect(result.q).toBeUndefined();
    });

    it('geo used over city when both present and no destinationId', () => {
        const entities = {
            city: 'Rosario',
            latitude: -32.9442,
            longitude: -60.6505
        };
        const result = mapIntentToSearchParams(entities);
        expect(result.latitude).toBe('-32.9442');
        expect(result.longitude).toBe('-60.6505');
        expect(result.q).toBeUndefined();
    });

    it('city emitted as q when only city present', () => {
        const entities = { city: 'Concepción del Uruguay' };
        const result = mapIntentToSearchParams(entities);
        expect(result.q).toBe('Concepción del Uruguay');
        expect(result.destinationId).toBeUndefined();
        expect(result.latitude).toBeUndefined();
    });

    it('no location param emitted when no location field set', () => {
        const result = mapIntentToSearchParams({});
        expect(result.destinationId).toBeUndefined();
        expect(result.latitude).toBeUndefined();
        expect(result.longitude).toBeUndefined();
        expect(result.q).toBeUndefined();
    });

    it('longitude alone does NOT emit geo (needs both lat + lng)', () => {
        const entities = { longitude: -58.38 };
        const result = mapIntentToSearchParams(entities);
        expect(result.longitude).toBeUndefined();
        expect(result.latitude).toBeUndefined();
    });

    it('latitude alone does NOT emit geo (needs both lat + lng)', () => {
        const entities = { latitude: -34.6 };
        const result = mapIntentToSearchParams(entities);
        expect(result.latitude).toBeUndefined();
        expect(result.longitude).toBeUndefined();
    });
});

// ─── resolvedDestinationId (server-resolved from city, fix #4) ───────────────

describe('mapIntentToSearchParams — resolvedDestinationId (city → destination resolution)', () => {
    it('resolvedDestinationId wins over entities.destinationId, geo, and city', () => {
        // Arrange: the route handler resolved entities.city to a real destination
        // AND the model also hallucinated an entities.destinationId — the
        // server-verified resolution must win.
        const entities = {
            destinationId: 'a0000000-0000-4000-8000-000000000099',
            city: 'Colón',
            latitude: -32.22,
            longitude: -58.14
        };

        // Act
        const result = mapIntentToSearchParams(
            entities,
            [],
            [],
            'b0000000-0000-4000-8000-000000000042'
        );

        // Assert
        expect(result.destinationId).toBe('b0000000-0000-4000-8000-000000000042');
        expect(result.q).toBeUndefined();
        expect(result.latitude).toBeUndefined();
    });

    it('city resolved to a known destination → emits destinationId, not q', () => {
        // Arrange: a bare city name that the route handler resolved server-side.
        const entities = { city: 'Colón' };

        // Act
        const result = mapIntentToSearchParams(
            entities,
            [],
            [],
            'c0000000-0000-4000-8000-000000000001'
        );

        // Assert
        expect(result.destinationId).toBe('c0000000-0000-4000-8000-000000000001');
        expect(result.q).toBeUndefined();
    });

    it('city NOT resolved (resolvedDestinationId undefined) → falls back to q', () => {
        // Arrange: the route handler could not match the city to a known
        // destination — resolvedDestinationId stays undefined (the default).
        const entities = { city: 'Nowhereland' };

        // Act
        const result = mapIntentToSearchParams(entities);

        // Assert
        expect(result.q).toBe('Nowhereland');
        expect(result.destinationId).toBeUndefined();
    });

    it('resolvedDestinationId absent (not passed) → existing priority order applies unchanged', () => {
        const entities = { destinationId: 'a0000000-0000-4000-8000-000000000005' };
        const result = mapIntentToSearchParams(entities, [], []);
        expect(result.destinationId).toBe('a0000000-0000-4000-8000-000000000005');
    });
});

// ─── Nil-UUID destination (HOS-298) ──────────────────────────────────────────

describe('mapIntentToSearchParams — nil-UUID destination (HOS-298 regression)', () => {
    const NIL = '00000000-0000-0000-0000-000000000000';

    it('drops a nil-UUID destinationId instead of filtering by a destination that cannot exist', () => {
        // On a refinement turn over a search that named NO destination, the
        // model sometimes emits the nil UUID as a "there is a destination, I
        // just do not know which" placeholder. `z.string().uuid()` accepts it —
        // it is syntactically a valid UUID — so it reached the query, matched
        // no destination at all, and returned zero results the user never asked
        // for, plus an unnamed "Destino filtrado" chip.
        const result = mapIntentToSearchParams({ destinationId: NIL });

        // Dropped entirely: the right outcome is NO destination filter, i.e.
        // the whole catalogue. Emitting an empty value instead would be a
        // different bug — see the empty-array gotcha documented in
        // search-chat.ts, where an empty destinationIds means "full catalogue".
        expect(result.destinationId).toBeUndefined();
        expect(result.q).toBeUndefined();
    });

    it('falls through to the next location signal when the destination is the nil UUID', () => {
        // The placeholder must not shadow a location the user really did give.
        const result = mapIntentToSearchParams({
            destinationId: NIL,
            latitude: -32.22,
            longitude: -58.14,
            radius: 25
        });

        expect(result.destinationId).toBeUndefined();
        expect(result.latitude).toBe('-32.22');
        expect(result.longitude).toBe('-58.14');
        expect(result.radius).toBe('25');
    });

    it('falls back to the city keyword when the destination is the nil UUID', () => {
        const result = mapIntentToSearchParams({ destinationId: NIL, city: 'Colón' });

        expect(result.destinationId).toBeUndefined();
        expect(result.q).toBe('Colón');
    });

    it('still prefers a server-resolved destination over a nil-UUID one', () => {
        const result = mapIntentToSearchParams(
            { destinationId: NIL, city: 'Colón' },
            [],
            [],
            'b0000000-0000-4000-8000-000000000042'
        );

        expect(result.destinationId).toBe('b0000000-0000-4000-8000-000000000042');
    });

    it('leaves every other filter of the turn untouched', () => {
        // The refinement the user actually asked for must survive: dropping a
        // bogus destination is not a reason to lose the rest of the query.
        const result = mapIntentToSearchParams({
            destinationId: NIL,
            accommodationType: AccommodationTypeEnum.COUNTRY_HOUSE,
            minGuests: 6,
            allowsPets: true
        });

        expect(result.destinationId).toBeUndefined();
        expect(result.type).toBe(AccommodationTypeEnum.COUNTRY_HOUSE);
        expect(result.minGuests).toBe('6');
        expect(result.allowsPets).toBe('true');
    });
});

// ─── Entity sanitisation (HOS-298) ───────────────────────────────────────────

describe('sanitizeSearchIntentEntities (HOS-298 regression)', () => {
    const NIL = '00000000-0000-0000-0000-000000000000';

    it('strips a nil-UUID destinationId from the entities themselves', () => {
        // This is the half that breaks the self-reinforcing loop. The entities
        // object outlives the query built from it: it is echoed to the client
        // as `filters.intent`, stored there, and re-sent as `currentFilters`
        // next turn — where it enters the prompt's CURRENT FILTER SET and the
        // "carry filters over unchanged" rule makes the model keep emitting it.
        // Cleaning only the query would leave the chip and the empty results
        // exactly as reported, for the rest of the conversation.
        const result = sanitizeSearchIntentEntities({ destinationId: NIL, minGuests: 6 });

        expect(result.destinationId).toBeUndefined();
        // Everything the user actually asked for survives.
        expect(result.minGuests).toBe(6);
    });

    it('strips a blank destinationId', () => {
        expect(
            sanitizeSearchIntentEntities({ destinationId: '   ' }).destinationId
        ).toBeUndefined();
    });

    it('keeps a real destinationId untouched', () => {
        const real = 'a0000000-0000-4000-8000-000000000001';
        expect(sanitizeSearchIntentEntities({ destinationId: real }).destinationId).toBe(real);
    });

    it('returns the very same object when there is nothing to strip', () => {
        // Not a contract anyone depends on (the route compares the slot, not
        // the reference), but copying an untouched entity set on every turn
        // would be pure waste.
        const entities = { city: 'Colón', minGuests: 4 };
        expect(sanitizeSearchIntentEntities(entities)).toBe(entities);

        const withReal = { destinationId: 'a0000000-0000-4000-8000-000000000002' };
        expect(sanitizeSearchIntentEntities(withReal)).toBe(withReal);
    });

    it('does not invent a destinationId key when the turn had none', () => {
        const result = sanitizeSearchIntentEntities({ city: 'Colón' });
        expect('destinationId' in result).toBe(false);
    });

    it('DELETES the destinationId key rather than setting it to undefined', () => {
        // `toBeUndefined()` passes either way, which is why the original fix
        // could ship with the key still present. Two consumers count keys —
        // `buildConversationalSearchPrompt` and `buildSearchReplyMessages` both
        // branch on `Object.keys(...).length > 0` — so a leftover own key with
        // an undefined value is NOT equivalent to absence: it turns "no filters
        // were extracted" into "here are your filters: {}".
        const result = sanitizeSearchIntentEntities({ destinationId: NIL });

        expect('destinationId' in result).toBe(false);
        expect(Object.keys(result)).toHaveLength(0);
    });

    it('leaves no orphaned locationType behind when it only described the dropped id', () => {
        // `locationType: 'destinationId'` with no id is the "there is a
        // destination, I just do not know which" state in written form. Fed
        // back as the next turn's CURRENT FILTER SET, next to the prompt rule
        // that a message naming no destination KEEPS the current one, it is an
        // invitation to invent another id.
        const result = sanitizeSearchIntentEntities({
            locationType: 'destinationId',
            destinationId: NIL,
            minGuests: 6
        });

        expect('locationType' in result).toBe(false);
        expect('destinationId' in result).toBe(false);
        expect(result.minGuests).toBe(6);
    });

    it('keeps a locationType that describes a slot which survived', () => {
        const result = sanitizeSearchIntentEntities({
            locationType: 'city',
            city: 'Colón',
            destinationId: NIL
        });

        expect(result.locationType).toBe('city');
        expect(result.city).toBe('Colón');
        expect('destinationId' in result).toBe(false);
    });

    it('clears an ALREADY-orphaned locationType that arrives with no destinationId key at all', () => {
        // HOS-298 round 2. This was a no-op: the orphan guard only ran as a
        // side effect of removing an id, so it never fired on the shape that
        // actually creates orphans in production. The web client's
        // `removeFilter` deletes ONLY the requested key, so removing the
        // destination chip leaves exactly this, and it is echoed straight back
        // as the next turn's `currentFilters`.
        const result = sanitizeSearchIntentEntities({
            locationType: 'destinationId',
            minGuests: 6
        });

        expect('locationType' in result).toBe(false);
        expect('destinationId' in result).toBe(false);
        expect(result.minGuests).toBe(6);
    });

    it('does not touch an entity set whose locationType describes a surviving slot and has no id', () => {
        // Negative control for the sweep above: no id key, but the hint is
        // honest, so the same reference comes back.
        const entities = { locationType: 'city' as const, city: 'Colón' };
        expect(sanitizeSearchIntentEntities(entities)).toBe(entities);

        const geo = { locationType: 'geo' as const, latitude: -32.4, longitude: -58.2 };
        expect(sanitizeSearchIntentEntities(geo)).toBe(geo);
    });
});

// ─── dropDestinationId (HOS-298) ─────────────────────────────────────────────

describe('dropDestinationId (HOS-298)', () => {
    it('removes a syntactically fine id that the DB check rejected', () => {
        // The route calls this directly when the destinations table has no such
        // row. The value here is the RFC 4122 example UUID — the exact shape the
        // cheap nil/blank guard waves through.
        const result = dropDestinationId({
            destinationId: '123e4567-e89b-12d3-a456-426614174000',
            minGuests: 6
        });

        expect('destinationId' in result).toBe(false);
        expect(result.minGuests).toBe(6);
    });

    it('does not add a locationType key when the entities never had one', () => {
        const result = dropDestinationId({
            destinationId: '123e4567-e89b-12d3-a456-426614174000'
        });

        expect('locationType' in result).toBe(false);
        expect(Object.keys(result)).toHaveLength(0);
    });

    it('returns the input untouched when there is no destinationId key', () => {
        const entities = { city: 'Colón' };
        expect(dropDestinationId(entities)).toBe(entities);
    });

    it('strips an orphaned locationType even when there is no destinationId key to remove', () => {
        // HOS-298 round 2: the early `if (!('destinationId' in entities)) return`
        // made the orphan guard unreachable on the exact shape production
        // produces (the web client's chip removal deletes only the id key).
        const result = dropDestinationId({
            locationType: 'destinationId',
            minGuests: 6
        });

        expect('locationType' in result).toBe(false);
        expect(result.minGuests).toBe(6);
    });
});

// ─── Radius clamping ─────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — radius clamping', () => {
    it('radius passed through unchanged when <= 500', () => {
        const result = mapIntentToSearchParams({ latitude: -32, longitude: -58, radius: 300 });
        expect(result.radius).toBe('300');
    });

    it('radius clamped to 500 when > 500 (AC-16)', () => {
        const result = mapIntentToSearchParams({ latitude: -32, longitude: -58, radius: 999 });
        expect(result.radius).toBe('500');
    });

    it('radius at exactly 500 is not clamped', () => {
        const result = mapIntentToSearchParams({ latitude: -32, longitude: -58, radius: 500 });
        expect(result.radius).toBe('500');
    });

    it('radius omitted when lat + lng not both present', () => {
        const result = mapIntentToSearchParams({ latitude: -32, radius: 100 });
        expect(result.radius).toBeUndefined();
    });

    it('regression HOS-207: schema-parsed radius:0 (with lat+lng) emits no radius param', () => {
        // Arrange: mirror the real flow — entities always reach the mapper after
        // SearchIntentEntitiesSchema parse. The schema keeps the model's
        // `radius: 0` sentinel as 0 (it cannot transform — it is serialized to
        // JSON Schema for generateObject), so the mapper's geo branch is what
        // must treat 0 as unset and NOT forward `radius: '0'` (which would 400
        // the downstream accommodation search whose radius is still `.positive()`).
        const parsed = SearchIntentEntitiesSchema.safeParse({
            latitude: -32,
            longitude: -58,
            radius: 0
        });
        expect(parsed.success).toBe(true);
        if (!parsed.success) {
            return;
        }
        // Act
        const result = mapIntentToSearchParams(parsed.data);
        // Assert: geo coords still forwarded, radius dropped.
        expect(result.latitude).toBe('-32');
        expect(result.longitude).toBe('-58');
        expect(result.radius).toBeUndefined();
    });
});

// ─── Accommodation type ───────────────────────────────────────────────────────

describe('mapIntentToSearchParams — accommodation type', () => {
    // Use Object.values(AccommodationTypeEnum).length instead of hard-coding 10 (§8.4)
    it(`maps all ${Object.values(AccommodationTypeEnum).length} accommodation types to type param`, () => {
        for (const typeValue of Object.values(AccommodationTypeEnum)) {
            const result = mapIntentToSearchParams({ accommodationType: typeValue });
            expect(result.type).toBe(typeValue);
        }
    });

    it('AC-2: accommodationType CABIN → type CABIN', () => {
        const result = mapIntentToSearchParams({ accommodationType: AccommodationTypeEnum.CABIN });
        expect(result.type).toBe('CABIN');
    });

    it('type omitted when accommodationType not set', () => {
        const result = mapIntentToSearchParams({});
        expect(result.type).toBeUndefined();
    });
});

// ─── Guest capacity ───────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — guest capacity', () => {
    it('AC-2: minGuests 4 → minGuests "4"', () => {
        const result = mapIntentToSearchParams({ minGuests: 4 });
        expect(result.minGuests).toBe('4');
    });

    it('min < max (explicit range, e.g. "between 2 and 6 people") → both emitted', () => {
        const result = mapIntentToSearchParams({ minGuests: 2, maxGuests: 6 });
        expect(result.minGuests).toBe('2');
        expect(result.maxGuests).toBe('6');
    });

    it('conflict: minGuests > maxGuests → drops maxGuests (§5.3)', () => {
        const result = mapIntentToSearchParams({ minGuests: 5, maxGuests: 2 });
        expect(result.minGuests).toBe('5');
        expect(result.maxGuests).toBeUndefined();
    });

    it('equal minGuests == maxGuests → collapses to minGuests only (fix: capacity is >=, not exact-match)', () => {
        // Arrange / Act: "for 4 people" must mean capacity >= 4, not capacity === 4 —
        // an accommodation has a single `capacity` value, so emitting maxGuests=4
        // here would wrongly exclude accommodations that comfortably fit more guests.
        const result = mapIntentToSearchParams({ minGuests: 4, maxGuests: 4 });
        // Assert
        expect(result.minGuests).toBe('4');
        expect(result.maxGuests).toBeUndefined();
    });

    it('only maxGuests set → emitted correctly', () => {
        const result = mapIntentToSearchParams({ maxGuests: 8 });
        expect(result.maxGuests).toBe('8');
        expect(result.minGuests).toBeUndefined();
    });
});

// ─── Bedroom count ────────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — bedroom count', () => {
    it('both minBedrooms and maxBedrooms in valid range → both emitted', () => {
        const result = mapIntentToSearchParams({ minBedrooms: 1, maxBedrooms: 3 });
        expect(result.minBedrooms).toBe('1');
        expect(result.maxBedrooms).toBe('3');
    });

    it('conflict: minBedrooms > maxBedrooms → drops maxBedrooms (§5.3 expanded row)', () => {
        const result = mapIntentToSearchParams({ minBedrooms: 4, maxBedrooms: 2 });
        expect(result.minBedrooms).toBe('4');
        expect(result.maxBedrooms).toBeUndefined();
    });

    it('equal minBedrooms == maxBedrooms → collapses to minBedrooms only (fix: capacity is >=, not exact-match)', () => {
        const result = mapIntentToSearchParams({ minBedrooms: 2, maxBedrooms: 2 });
        expect(result.minBedrooms).toBe('2');
        expect(result.maxBedrooms).toBeUndefined();
    });

    it('min < max (explicit range) → both emitted', () => {
        const result = mapIntentToSearchParams({ minBedrooms: 1, maxBedrooms: 4 });
        expect(result.minBedrooms).toBe('1');
        expect(result.maxBedrooms).toBe('4');
    });

    it('only minBedrooms set → emitted without maxBedrooms', () => {
        const result = mapIntentToSearchParams({ minBedrooms: 2 });
        expect(result.minBedrooms).toBe('2');
        expect(result.maxBedrooms).toBeUndefined();
    });

    it('only maxBedrooms set → emitted without minBedrooms', () => {
        const result = mapIntentToSearchParams({ maxBedrooms: 5 });
        expect(result.maxBedrooms).toBe('5');
        expect(result.minBedrooms).toBeUndefined();
    });
});

// ─── Bathroom count ───────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — bathroom count', () => {
    it('both minBathrooms and maxBathrooms in valid range → both emitted', () => {
        const result = mapIntentToSearchParams({ minBathrooms: 1, maxBathrooms: 2 });
        expect(result.minBathrooms).toBe('1');
        expect(result.maxBathrooms).toBe('2');
    });

    it('conflict: minBathrooms > maxBathrooms → drops maxBathrooms (§5.3 expanded row)', () => {
        const result = mapIntentToSearchParams({ minBathrooms: 3, maxBathrooms: 1 });
        expect(result.minBathrooms).toBe('3');
        expect(result.maxBathrooms).toBeUndefined();
    });

    it('equal minBathrooms == maxBathrooms → collapses to minBathrooms only (fix: capacity is >=, not exact-match)', () => {
        const result = mapIntentToSearchParams({ minBathrooms: 2, maxBathrooms: 2 });
        expect(result.minBathrooms).toBe('2');
        expect(result.maxBathrooms).toBeUndefined();
    });

    it('min < max (explicit range) → both emitted', () => {
        const result = mapIntentToSearchParams({ minBathrooms: 1, maxBathrooms: 3 });
        expect(result.minBathrooms).toBe('1');
        expect(result.maxBathrooms).toBe('3');
    });

    it('only minBathrooms → emitted without maxBathrooms', () => {
        const result = mapIntentToSearchParams({ minBathrooms: 1 });
        expect(result.minBathrooms).toBe('1');
        expect(result.maxBathrooms).toBeUndefined();
    });

    it('only maxBathrooms → emitted without minBathrooms', () => {
        const result = mapIntentToSearchParams({ maxBathrooms: 3 });
        expect(result.maxBathrooms).toBe('3');
        expect(result.minBathrooms).toBeUndefined();
    });
});

// ─── Price ────────────────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — price', () => {
    it('valid price range → both minPrice and maxPrice emitted', () => {
        const result = mapIntentToSearchParams({ minPrice: 50, maxPrice: 200 });
        expect(result.minPrice).toBe('50');
        expect(result.maxPrice).toBe('200');
    });

    it('AC-14/§5.3: conflicting price (minPrice > maxPrice) → both dropped', () => {
        const result = mapIntentToSearchParams({ minPrice: 300, maxPrice: 100 });
        expect(result.minPrice).toBeUndefined();
        expect(result.maxPrice).toBeUndefined();
    });

    it('equal minPrice == maxPrice → both emitted', () => {
        const result = mapIntentToSearchParams({ minPrice: 100, maxPrice: 100 });
        expect(result.minPrice).toBe('100');
        expect(result.maxPrice).toBe('100');
    });

    it('only minPrice set → emitted without maxPrice', () => {
        const result = mapIntentToSearchParams({ minPrice: 50 });
        expect(result.minPrice).toBe('50');
        expect(result.maxPrice).toBeUndefined();
    });

    it('only maxPrice set → emitted without minPrice', () => {
        const result = mapIntentToSearchParams({ maxPrice: 150 });
        expect(result.maxPrice).toBe('150');
        expect(result.minPrice).toBeUndefined();
    });

    it('zero minPrice → emitted (valid non-negative value)', () => {
        const result = mapIntentToSearchParams({ minPrice: 0, maxPrice: 100 });
        expect(result.minPrice).toBe('0');
    });
});

// ─── Currency ─────────────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — currency', () => {
    it('currency emitted when minPrice present (§5.3)', () => {
        const result = mapIntentToSearchParams({ minPrice: 50, currency: PriceCurrencyEnum.USD });
        expect(result.currency).toBe('USD');
    });

    it('currency emitted when maxPrice present', () => {
        const result = mapIntentToSearchParams({ maxPrice: 200, currency: PriceCurrencyEnum.ARS });
        expect(result.currency).toBe('ARS');
    });

    it('currency emitted when both prices present in valid range', () => {
        const result = mapIntentToSearchParams({
            minPrice: 50,
            maxPrice: 200,
            currency: PriceCurrencyEnum.USD
        });
        expect(result.currency).toBe('USD');
    });

    it('currency NOT emitted when both prices dropped (conflict)', () => {
        const result = mapIntentToSearchParams({
            minPrice: 300,
            maxPrice: 100,
            currency: PriceCurrencyEnum.USD
        });
        expect(result.currency).toBeUndefined();
    });

    it('currency NOT emitted when no price params at all', () => {
        const result = mapIntentToSearchParams({ currency: PriceCurrencyEnum.USD });
        expect(result.currency).toBeUndefined();
    });
});

// ─── Rating ───────────────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — rating', () => {
    it('valid rating range → both emitted', () => {
        const result = mapIntentToSearchParams({ minRating: 3, maxRating: 5 });
        expect(result.minRating).toBe('3');
        expect(result.maxRating).toBe('5');
    });

    it('AC-15: rating values clamped to [0, 5]', () => {
        const result = mapIntentToSearchParams({ minRating: -1, maxRating: 6 });
        expect(result.minRating).toBe('0');
        expect(result.maxRating).toBe('5');
    });

    it('AC-16: after clamping minRating > maxRating → maxRating dropped', () => {
        // minRating=4, maxRating=2 → clamped same values, min > max → drop maxRating
        const result = mapIntentToSearchParams({ minRating: 4, maxRating: 2 });
        expect(result.minRating).toBe('4');
        expect(result.maxRating).toBeUndefined();
    });

    it('equal minRating == maxRating (after clamp) → both emitted', () => {
        const result = mapIntentToSearchParams({ minRating: 3, maxRating: 3 });
        expect(result.minRating).toBe('3');
        expect(result.maxRating).toBe('3');
    });

    it('only minRating → emitted without maxRating', () => {
        const result = mapIntentToSearchParams({ minRating: 3.5 });
        expect(result.minRating).toBe('3.5');
        expect(result.maxRating).toBeUndefined();
    });

    it('only maxRating → emitted without minRating', () => {
        const result = mapIntentToSearchParams({ maxRating: 4 });
        expect(result.maxRating).toBe('4');
        expect(result.minRating).toBeUndefined();
    });

    it('only maxRating with no minRating → maxRating emitted (no min to compare against)', () => {
        const result = mapIntentToSearchParams({ maxRating: 1 });
        expect(result.maxRating).toBe('1');
    });
});

// ─── Boolean amenity shortcuts ────────────────────────────────────────────────

describe('mapIntentToSearchParams — boolean amenity shortcuts', () => {
    it('AC-2 / §8.1: hasPool true → "true" string (not boolean)', () => {
        const result = mapIntentToSearchParams({ hasPool: true });
        expect(result.hasPool).toBe('true');
        expect(typeof result.hasPool).toBe('string');
    });

    it('hasWifi true → "true" string (not boolean)', () => {
        const result = mapIntentToSearchParams({ hasWifi: true });
        expect(result.hasWifi).toBe('true');
        expect(typeof result.hasWifi).toBe('string');
    });

    it('allowsPets true → "true" string (not boolean)', () => {
        const result = mapIntentToSearchParams({ allowsPets: true });
        expect(result.allowsPets).toBe('true');
        expect(typeof result.allowsPets).toBe('string');
    });

    it('hasParking true → "true" string (not boolean)', () => {
        const result = mapIntentToSearchParams({ hasParking: true });
        expect(result.hasParking).toBe('true');
        expect(typeof result.hasParking).toBe('string');
    });

    it('hasPool false → omitted (not "false")', () => {
        const result = mapIntentToSearchParams({ hasPool: false });
        expect(result.hasPool).toBeUndefined();
    });

    it('hasWifi undefined → omitted', () => {
        const result = mapIntentToSearchParams({});
        expect(result.hasWifi).toBeUndefined();
    });
});

// ─── Amenities ────────────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — amenities', () => {
    it('AC-19: resolved amenity IDs forwarded to amenities param', () => {
        const ids = ['uuid-001', 'uuid-002'];
        const result = mapIntentToSearchParams({}, ids);
        expect(result.amenities).toEqual(ids);
    });

    it('empty resolvedAmenityIds → amenities omitted', () => {
        const result = mapIntentToSearchParams({}, []);
        expect(result.amenities).toBeUndefined();
    });

    it('default resolvedAmenityIds (not passed) → amenities omitted', () => {
        const result = mapIntentToSearchParams({});
        expect(result.amenities).toBeUndefined();
    });

    it('resolvedAmenityIds immutably copied (mutation of input does not affect output)', () => {
        const ids = ['uuid-a'];
        const result = mapIntentToSearchParams({}, ids);
        ids.push('uuid-b');
        expect((result.amenities as string[]).length).toBe(1);
    });
});

// ─── Features ─────────────────────────────────────────────────────────────────

describe('mapIntentToSearchParams — features', () => {
    it('resolved feature IDs forwarded to features param', () => {
        const ids = ['feat-001', 'feat-002'];
        const result = mapIntentToSearchParams({}, [], ids);
        expect(result.features).toEqual(ids);
    });

    it('empty resolvedFeatureIds → features omitted', () => {
        const result = mapIntentToSearchParams({}, [], []);
        expect(result.features).toBeUndefined();
    });

    it('default resolvedFeatureIds (not passed) → features omitted', () => {
        const result = mapIntentToSearchParams({});
        expect(result.features).toBeUndefined();
    });
});

// ─── Availability dates ───────────────────────────────────────────────────────

describe('mapIntentToSearchParams — availability dates', () => {
    it('valid date range → both emitted as ISO YYYY-MM-DD strings', () => {
        const result = mapIntentToSearchParams({ checkIn: '2026-07-01', checkOut: '2026-07-08' });
        expect(result.checkIn).toBe('2026-07-01');
        expect(result.checkOut).toBe('2026-07-08');
    });

    it('AC-19: checkOut <= checkIn (same date) → both dropped', () => {
        const result = mapIntentToSearchParams({ checkIn: '2026-07-01', checkOut: '2026-07-01' });
        expect(result.checkIn).toBeUndefined();
        expect(result.checkOut).toBeUndefined();
    });

    it('checkOut before checkIn → both dropped', () => {
        const result = mapIntentToSearchParams({ checkIn: '2026-07-10', checkOut: '2026-07-05' });
        expect(result.checkIn).toBeUndefined();
        expect(result.checkOut).toBeUndefined();
    });

    it('only checkIn provided → emitted alone', () => {
        const result = mapIntentToSearchParams({ checkIn: '2026-08-01' });
        expect(result.checkIn).toBe('2026-08-01');
        expect(result.checkOut).toBeUndefined();
    });

    it('only checkOut provided → emitted alone', () => {
        const result = mapIntentToSearchParams({ checkOut: '2026-08-15' });
        expect(result.checkOut).toBe('2026-08-15');
        expect(result.checkIn).toBeUndefined();
    });
});

// ─── Whitelist enforcement / unknown slots ────────────────────────────────────

describe('mapIntentToSearchParams — whitelist enforcement', () => {
    it('AC-5: unknown extra keys on entities are NOT forwarded', () => {
        // Simulate model returning an extra hallucinated field.
        // Cast through unknown to allow injecting non-typed field for test.
        const entities = {
            minGuests: 2,
            vibe: 'romantic'
        } as unknown as Parameters<typeof mapIntentToSearchParams>[0];
        const result = mapIntentToSearchParams(entities);
        expect(result.minGuests).toBe('2');
        expect('vibe' in result).toBe(false);
    });

    it('locationType internal hint is never emitted', () => {
        const entities = { locationType: 'city' as const, city: 'Rosario' };
        const result = mapIntentToSearchParams(entities);
        expect('locationType' in result).toBe(false);
        // city IS emitted as q
        expect(result.q).toBe('Rosario');
    });

    it('amenitySlugs internal hint is never emitted as a param', () => {
        const entities = { amenitySlugs: ['pool', 'wifi'] };
        const result = mapIntentToSearchParams(entities);
        expect('amenitySlugs' in result).toBe(false);
        // resolvedAmenityIds default is [] → amenities omitted
        expect(result.amenities).toBeUndefined();
    });

    it('featureSlugs internal hint is never emitted as a param', () => {
        const entities = { featureSlugs: ['beach', 'mountain'] };
        const result = mapIntentToSearchParams(entities);
        expect('featureSlugs' in result).toBe(false);
        expect(result.features).toBeUndefined();
    });

    it('expandToNearby internal hint is never emitted as a param (HOS-111 T-012/T-013)', () => {
        // expandToNearby is a pure signal read by the search-chat route handler
        // (T-013) to trigger nearby-destination resolution — it is never a
        // valid AccommodationSearchHttp query param, so the whitelist mapper
        // must drop it like locationType/amenitySlugs/featureSlugs.
        const entities = {
            destinationId: '11111111-1111-4111-8111-111111111111',
            expandToNearby: true
        };
        const result = mapIntentToSearchParams(entities);
        expect('expandToNearby' in result).toBe(false);
        expect(result.destinationId).toBe('11111111-1111-4111-8111-111111111111');
    });

    it('empty entities object returns empty record', () => {
        const result = mapIntentToSearchParams({});
        expect(Object.keys(result)).toHaveLength(0);
    });
});

// ─── AC-2 composite: full example from spec ──────────────────────────────────

describe('mapIntentToSearchParams — AC-2 composite test', () => {
    it('entities from §7 AC-2 produce the expected mapped params', () => {
        // Arrange: { minGuests: 4, hasPool: true, accommodationType: 'CABIN' }
        const entities = {
            minGuests: 4,
            hasPool: true,
            accommodationType: AccommodationTypeEnum.CABIN
        };

        // Act
        const result = mapIntentToSearchParams(entities);

        // Assert
        expect(result.minGuests).toBe('4');
        expect(result.hasPool).toBe('true');
        expect(result.type).toBe('CABIN');
    });
});

// ─── Full slot coverage smoke test ───────────────────────────────────────────

describe('mapIntentToSearchParams — full slot output keys', () => {
    it('all expected output keys present for a maximal entity set', () => {
        const entities = {
            destinationId: 'b0000000-0000-4000-8000-000000000001',
            accommodationType: AccommodationTypeEnum.APARTMENT,
            minGuests: 2,
            maxGuests: 4,
            minBedrooms: 1,
            maxBedrooms: 3,
            minBathrooms: 1,
            maxBathrooms: 2,
            minPrice: 50,
            maxPrice: 200,
            currency: PriceCurrencyEnum.USD,
            minRating: 3,
            maxRating: 5,
            hasPool: true,
            hasWifi: true,
            allowsPets: true,
            hasParking: true,
            checkIn: '2026-09-01',
            checkOut: '2026-09-10'
        };

        const result = mapIntentToSearchParams(entities, ['a-uuid-1'], ['f-uuid-1']);

        expect(result.destinationId).toBe('b0000000-0000-4000-8000-000000000001');
        expect(result.type).toBe('APARTMENT');
        expect(result.minGuests).toBe('2');
        expect(result.maxGuests).toBe('4');
        expect(result.minBedrooms).toBe('1');
        expect(result.maxBedrooms).toBe('3');
        expect(result.minBathrooms).toBe('1');
        expect(result.maxBathrooms).toBe('2');
        expect(result.minPrice).toBe('50');
        expect(result.maxPrice).toBe('200');
        expect(result.currency).toBe('USD');
        expect(result.minRating).toBe('3');
        expect(result.maxRating).toBe('5');
        expect(result.hasPool).toBe('true');
        expect(result.hasWifi).toBe('true');
        expect(result.allowsPets).toBe('true');
        expect(result.hasParking).toBe('true');
        expect(result.amenities).toEqual(['a-uuid-1']);
        expect(result.features).toEqual(['f-uuid-1']);
        expect(result.checkIn).toBe('2026-09-01');
        expect(result.checkOut).toBe('2026-09-10');
    });
});

// ─── dropUnresolvedCatalogSlugs (HOS-3032) ────────────────────────────────────

describe('dropUnresolvedCatalogSlugs (HOS-3032)', () => {
    it('removes only the unresolved amenity and feature slugs', () => {
        const result = dropUnresolvedCatalogSlugs({
            entities: { amenitySlugs: ['pool', 'bbq'], featureSlugs: ['quiet_zone', 'nope'] },
            amenitySlugs: ['bbq'],
            featureSlugs: ['nope']
        });
        expect(result.amenitySlugs).toEqual(['pool']);
        expect(result.featureSlugs).toEqual(['quiet_zone']);
    });

    it('drops an array emptied by the removal instead of keeping []', () => {
        const result = dropUnresolvedCatalogSlugs({
            entities: { amenitySlugs: ['bbq'], city: 'Colón' },
            amenitySlugs: ['bbq'],
            featureSlugs: []
        });
        expect('amenitySlugs' in result).toBe(false);
        expect(result.city).toBe('Colón');
    });

    it('leaves entities without slug arrays untouched', () => {
        const result = dropUnresolvedCatalogSlugs({
            entities: { city: 'Colón' },
            amenitySlugs: ['bbq'],
            featureSlugs: []
        });
        expect(result).toEqual({ city: 'Colón' });
    });
});
