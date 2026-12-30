/**
 * Search-intent → AccommodationSearchHttp mapper (SPEC-199 T-002).
 *
 * A pure function with zero DB calls, zero AI calls, and zero side effects.
 * Translates validated {@link SearchIntentEntities} slots to a flat
 * `Record<string, string | string[]>` that is URL-ready (no further
 * serialisation needed by callers).
 *
 * ## Responsibilities
 *
 * - **Whitelist enforcement**: only writes keys that exist in
 *   {@link AccommodationSearchHttpSchema}. Any slot not in the mapping table
 *   is silently dropped (R-1 hallucination defence).
 * - **Location priority** (exclusive): `destinationId` wins over geo, which
 *   wins over `city`. At most one location strategy is emitted.
 * - **Conflict / clamp rules**: guests, price, rating, and date conflicts are
 *   resolved by dropping or clamping per §5.3 of SPEC-199.
 * - **Boolean serialisation**: `hasPool`, `hasWifi`, `allowsPets`, and
 *   `hasParking` are emitted as the string `'true'` to match the
 *   `createBooleanQueryParam` contract used by `AccommodationSearchHttpSchema`.
 * - **Internal-hint keys dropped**: `locationType`, `amenitySlugs`, and
 *   `featureSlugs` are never forwarded as query params.
 *
 * @module apps/api/routes/ai/protected/search-intent.mapper
 */

import type { SearchIntentEntities } from '@repo/schemas';
import { isUsableEntityId } from '@repo/utils';

// ─── Constants ────────────────────────────────────────────────────────────────

/** Maximum allowed search radius in km (§5.3 clamp rule). */
const MAX_RADIUS_KM = 500;

/** Minimum rating boundary. */
const MIN_RATING = 0;

/** Maximum rating boundary. */
const MAX_RATING = 5;

// ─── Helper types ─────────────────────────────────────────────────────────────

/**
 * URL-ready output type.
 *
 * Keys must be valid {@link AccommodationSearchHttp} keys.
 * Values are strings or string arrays (no native booleans or numbers).
 */
type MappedParams = Record<string, string | string[]>;

// ─── Entity sanitisation ─────────────────────────────────────────────────────

/**
 * Remove the `destinationId` slot — and the `locationType` hint that only
 * describes it — from an entity set.
 *
 * Two details matter and are easy to get wrong:
 *
 * 1. **The key is DELETED, not set to `undefined`.** Two consumers branch on
 *    `Object.keys(entities).length > 0` (`buildConversationalSearchPrompt` and
 *    `buildSearchReplyMessages`), so an own key with an `undefined` value still
 *    counts as "there are filters": a turn whose only slot was a bogus
 *    destination would print `Extracted search filters: {}` to the reply model
 *    instead of taking the "no filters were extracted" branch, and would emit a
 *    `CURRENT FILTER SET: {}` block (plus the NEARBY EXPANSION instructions)
 *    into the next extraction prompt.
 * 2. **`locationType: 'destinationId'` goes with it.** Left behind it is an
 *    orphan that says "the location is a destination id" while no id exists —
 *    which is exactly the "there is a destination, I just do not know which"
 *    state that makes the model re-invent one, since the prompt tells it that a
 *    message naming no destination keeps the current one. Any other
 *    `locationType` (`city`, `geo`) still describes a slot that survived, so it
 *    is preserved.
 * 3. **An ALREADY-orphaned `locationType` is cleared on its own terms.** The
 *    function used to bail out on `!('destinationId' in entities)`, which made
 *    it a no-op for the shape `{ locationType: 'destinationId' }` with no id at
 *    all — and that shape is produced by production client code, not just in
 *    theory: `removeFilter` (`apps/web/src/components/ai-search/useSearchChat.ts`)
 *    deletes ONLY the requested key, so removing the destination chip leaves the
 *    hint behind. It is then echoed back as `currentFilters`, survives inbound
 *    sanitisation untouched, and lands in the prompt's CURRENT FILTER SET as
 *    precisely the state described above (HOS-298 round 2).
 *
 * @param entities - Entity set to strip.
 * @returns A copy without `destinationId` (and without an orphaned
 *   `locationType`), or the input unchanged when there was neither a
 *   `destinationId` key nor an orphaned `locationType: 'destinationId'`.
 */
export function dropDestinationId(entities: SearchIntentEntities): SearchIntentEntities {
    const hasOrphanedLocationTypeHint = entities.locationType === 'destinationId';
    if (!('destinationId' in entities) && !hasOrphanedLocationTypeHint) {
        return entities;
    }
    const { destinationId: _droppedDestinationId, ...rest } = entities;
    if (rest.locationType !== 'destinationId') {
        return rest;
    }
    const { locationType: _orphanedLocationType, ...withoutOrphanedLocationType } = rest;
    return withoutOrphanedLocationType;
}

/**
 * Remove amenity and feature slugs that the catalog lookup did not resolve
 * (HOS-3032).
 *
 * An unresolved slug filters nothing. Keeping it in the entities lets the reply
 * claim a filter that was never applied and lets the next turn carry it over.
 * Slugs not listed are left untouched, and an array emptied by the removal is
 * dropped rather than kept as `[]`.
 *
 * @param params.entities - Validated intent entities.
 * @param params.amenitySlugs - Amenity slugs that matched no catalog row.
 * @param params.featureSlugs - Feature slugs that matched no catalog row.
 * @returns A new entities object without the unresolved slugs.
 */
export function dropUnresolvedCatalogSlugs(params: {
    readonly entities: SearchIntentEntities;
    readonly amenitySlugs: readonly string[];
    readonly featureSlugs: readonly string[];
}): SearchIntentEntities {
    const { entities, amenitySlugs, featureSlugs } = params;
    const { amenitySlugs: currentAmenities, featureSlugs: currentFeatures, ...rest } = entities;
    const keptAmenities = currentAmenities?.filter((slug) => !amenitySlugs.includes(slug));
    const keptFeatures = currentFeatures?.filter((slug) => !featureSlugs.includes(slug));
    return {
        ...rest,
        ...(keptAmenities !== undefined && keptAmenities.length > 0
            ? { amenitySlugs: keptAmenities }
            : {}),
        ...(keptFeatures !== undefined && keptFeatures.length > 0
            ? { featureSlugs: keptFeatures }
            : {})
    };
}

/**
 * Strip model-emitted values that pass schema validation but cannot identify a
 * real row, so nothing downstream ever sees them.
 *
 * This is the CHEAP guard: it rejects a `destinationId` that is blank or the nil
 * UUID without touching the database. The model answers a refinement turn that
 * has no destination with the nil UUID as a "there is a destination, I just do
 * not know which" stand-in, and `z.string().uuid()` accepts it because it is
 * syntactically valid.
 *
 * It is deliberately NOT the whole defence. `entities.destinationId` has no
 * legitimate source at all — the extraction prompt gives the model no
 * destination-UUID allowlist (unlike `amenitySlugs`/`featureSlugs`, which are
 * constrained to a per-request list and re-resolved server-side), so every value
 * it carries is invented, and `123e4567-e89b-12d3-a456-426614174000` (the RFC
 * 4122 example UUID) would sail straight through this check. The route pairs
 * this with a `destinations`-table lookup (`destinationRowExists` in
 * `search-chat.ts`) that closes the class; this function stays as the pre-filter
 * that avoids paying for a query on a value already known to be junk, and as the
 * only affordable check on the INBOUND `currentFilters`, which are sanitised
 * before the LLM call and so cannot wait on a DB round-trip.
 *
 * Kept separate from {@link mapIntentToSearchParams} because the entities
 * object outlives the query built from it: it is also echoed back to the client
 * as `filters.intent`, stored there, and re-sent as `currentFilters` on the next
 * turn, where it lands in the prompt's CURRENT FILTER SET and the "carry
 * filters over unchanged" rule makes the model keep re-emitting it. Cleaning
 * only the query would leave that loop running for the rest of the conversation
 * (HOS-298).
 *
 * The cleanup cannot live in the schema: the same object is the
 * `generateObject` output schema, and transforms cannot be represented in JSON
 * Schema — the `radius: 0` sentinel hit the same wall and was likewise handled
 * by its consumers.
 *
 * It also clears an ORPHANED `locationType: 'destinationId'` — the hint with no
 * id beside it. That shape does not come from the model: the web client's
 * `removeFilter` deletes only the key the user removed, so unchecking the
 * destination chip produces it and the next turn echoes it straight back as
 * `currentFilters`. See {@link dropDestinationId} note 3 for why leaving it is
 * the same failure as leaving the id.
 *
 * @param entities - Validated entities straight from the model.
 * @returns The entities with unusable ids removed, or the input unchanged (the
 *   same reference) when there was nothing to strip.
 */
export function sanitizeSearchIntentEntities(entities: SearchIntentEntities): SearchIntentEntities {
    if (isUsableEntityId(entities.destinationId)) {
        return entities;
    }
    if (!('destinationId' in entities) && entities.locationType !== 'destinationId') {
        return entities;
    }
    return dropDestinationId(entities);
}

// ─── Pure mapper ─────────────────────────────────────────────────────────────

/**
 * Maps validated {@link SearchIntentEntities} to `AccommodationSearchHttp`
 * query params, URL-serialised and ready to append to a `URLSearchParams` instance.
 *
 * Rules applied (§5.3):
 * - Location priority (exclusive): `resolvedDestinationId` (server-resolved from
 *   `entities.city`) > `entities.destinationId` > geo (`lat`+`lng`) > `city` as `q`.
 * - `radius` is only emitted when both `latitude` and `longitude` are present.
 *   Clamped to {@link MAX_RADIUS_KM} km.
 * - Guests: if `minGuests > maxGuests`, `maxGuests` is dropped. If
 *   `minGuests === maxGuests`, `maxGuests` is ALSO dropped — an accommodation has
 *   a single `capacity` value filtered by `capacity >= minGuests` /
 *   `capacity <= maxGuests`, so "for N people" must collapse to `capacity >= N`,
 *   not an exact-match range (see the NOTE above the guest-capacity block below).
 * - Bedrooms / Bathrooms: same collapse-to-min rule as guests (min === max → only
 *   min emitted; min > max → max dropped as a conflict).
 * - Price: if `minPrice > maxPrice` (both present), both are dropped. Equal
 *   min/max IS kept (an exact price point is a legitimate query) — unlike
 *   guests/bedrooms/bathrooms, price has no capacity-style range semantics.
 * - Currency: only emitted when at least one price param was emitted.
 * - Rating: clamped to [0, 5]. If after clamping `minRating > maxRating`, `maxRating` is dropped.
 *   Equal min/max IS kept, same rationale as price.
 * - Booleans (`hasPool`, `hasWifi`, `allowsPets`, `hasParking`): emitted as the
 *   **string** `'true'` — never as a native boolean.
 * - Amenities: forwarded from `resolvedAmenityIds` only when non-empty.
 * - Features: forwarded from `resolvedFeatureIds` only when non-empty.
 * - Dates: `checkIn` / `checkOut` emitted as ISO date string (`YYYY-MM-DD`).
 *   If `checkOut <= checkIn`, both are dropped.
 * - Family: `SINGLE` / `MULTI` forwarded verbatim, the values the listing accepts (HOS-55).
 * - Internal hints (`locationType`, `amenitySlugs`, `featureSlugs`) are never emitted.
 *
 * @param entities - Validated {@link SearchIntentEntities} (all fields optional).
 * @param resolvedAmenityIds - UUID strings resolved from `entities.amenitySlugs`
 *   by the route handler (§5.4). Empty array → field omitted.
 * @param resolvedFeatureIds - UUID strings resolved from `entities.featureSlugs`
 *   by the route handler (§5.4). Empty array → field omitted.
 * @param resolvedDestinationId - Destination UUID resolved server-side from
 *   `entities.city` by the route handler (mirrors the amenity/feature slug
 *   resolution pattern). When present, wins over `entities.destinationId`, geo,
 *   and `city` — it is a strictly better match than a raw keyword search because
 *   it targets the `destinationId` filter directly instead of a free-text ILIKE
 *   on name/description. `undefined` when the city could not be resolved to a
 *   known destination, in which case the existing priority order applies.
 * @returns URL-ready params — pass directly to `URLSearchParams` without
 *   further conversion.
 */
export function mapIntentToSearchParams(
    entities: SearchIntentEntities,
    resolvedAmenityIds: readonly string[] = [],
    resolvedFeatureIds: readonly string[] = [],
    resolvedDestinationId?: string
): MappedParams {
    const params: MappedParams = {};

    // ── Location (exclusive, priority order) ─────────────────────────────────
    if (resolvedDestinationId !== undefined) {
        // Priority 0: server-resolved destination (from entities.city via the
        // route handler's DB lookup) — wins over everything, including a
        // model-hallucinated entities.destinationId, because it is verified
        // against the destinations table.
        params.destinationId = resolvedDestinationId;
    } else if (isUsableEntityId(entities.destinationId)) {
        // Priority 1: known destination UUID — wins over geo and city.
        //
        // HOS-298: gated on `isUsableEntityId`, not on `!== undefined`. The
        // model can answer with the nil UUID as a "there is a destination, I
        // just do not know which" placeholder, and `z.string().uuid()` accepts
        // it because it is syntactically valid. Forwarded, it filters by a
        // destination that cannot exist — zero results for a constraint the
        // user never expressed. Falling through instead lets a real location
        // signal (geo, city) win, or leaves the search unfiltered by location,
        // which is what "no destination" actually means.
        //
        // This is only the cheap half of the guard: an invented id that is
        // neither blank nor nil still reaches here, so the route verifies the
        // id against the `destinations` table before calling this mapper (see
        // `destinationRowExists` in `search-chat.ts`). The mapper stays pure and
        // DB-free, which is why the authoritative check cannot live here.
        params.destinationId = entities.destinationId;
    } else if (entities.latitude !== undefined && entities.longitude !== undefined) {
        // Priority 2: geo coords. Both lat + lng must be present together.
        params.latitude = String(entities.latitude);
        params.longitude = String(entities.longitude);

        // HOS-207: the model emits `radius: 0` to mean "no radius specified"
        // (0 !== undefined, so the schema keeps it). Treat 0 as unset — emitting
        // `radius: '0'` would 400 the downstream accommodation search, whose
        // `radius` is still `.positive()`. Only forward a real positive radius.
        if (entities.radius !== undefined && entities.radius > 0) {
            // Clamp radius to MAX_RADIUS_KM; only emit when lat+lng present.
            const clampedRadius = Math.min(entities.radius, MAX_RADIUS_KM);
            params.radius = String(clampedRadius);
        }
    } else if (entities.city !== undefined) {
        // Priority 3: city name as keyword search fallback (the city did not
        // resolve to a known destination — falls back to free-text search).
        params.q = entities.city;
    }

    // ── Accommodation type ────────────────────────────────────────────────────
    if (entities.accommodationType !== undefined) {
        params.type = entities.accommodationType;
    }

    // ── Family (complexes and hotels, or common listings only; HOS-55) ───────
    if (entities.family !== undefined) {
        params.family = entities.family;
    }

    // ── Guest capacity ────────────────────────────────────────────────────────
    // NOTE: an accommodation has a single `capacity` value (extraInfo.capacity);
    // minGuests filters `capacity >= min` and maxGuests filters `capacity <= max`.
    // "for N people" therefore means `capacity >= N`, NOT `capacity === N` — so
    // when min === max (the model expressed an exact headcount, not a range) only
    // minGuests is emitted; emitting maxGuests too would wrongly exclude larger
    // accommodations that comfortably fit N guests. An explicit range (min < max,
    // e.g. "between 4 and 6") still emits both.
    if (entities.minGuests !== undefined || entities.maxGuests !== undefined) {
        const min = entities.minGuests;
        const max = entities.maxGuests;

        if (min !== undefined && max !== undefined) {
            // Both present: drop maxGuests if it's less than minGuests, or if it
            // equals minGuests (exact headcount collapses to min-only).
            params.minGuests = String(min);
            if (max > min) {
                params.maxGuests = String(max);
            }
        } else if (min !== undefined) {
            params.minGuests = String(min);
        } else if (max !== undefined) {
            params.maxGuests = String(max);
        }
    }

    // ── Bedroom count ─────────────────────────────────────────────────────────
    // Same min-only collapse rule as guest capacity — see NOTE above.
    if (entities.minBedrooms !== undefined || entities.maxBedrooms !== undefined) {
        const min = entities.minBedrooms;
        const max = entities.maxBedrooms;

        if (min !== undefined && max !== undefined) {
            params.minBedrooms = String(min);
            if (max > min) {
                params.maxBedrooms = String(max);
            }
        } else if (min !== undefined) {
            params.minBedrooms = String(min);
        } else if (max !== undefined) {
            params.maxBedrooms = String(max);
        }
    }

    // ── Bathroom count ────────────────────────────────────────────────────────
    // Same min-only collapse rule as guest capacity — see NOTE above.
    if (entities.minBathrooms !== undefined || entities.maxBathrooms !== undefined) {
        const min = entities.minBathrooms;
        const max = entities.maxBathrooms;

        if (min !== undefined && max !== undefined) {
            params.minBathrooms = String(min);
            if (max > min) {
                params.maxBathrooms = String(max);
            }
        } else if (min !== undefined) {
            params.minBathrooms = String(min);
        } else if (max !== undefined) {
            params.maxBathrooms = String(max);
        }
    }

    // ── Price ─────────────────────────────────────────────────────────────────
    // If both present and minPrice > maxPrice, drop BOTH (conflicting range).
    let priceEmitted = false;

    if (entities.minPrice !== undefined && entities.maxPrice !== undefined) {
        if (entities.minPrice <= entities.maxPrice) {
            params.minPrice = String(entities.minPrice);
            params.maxPrice = String(entities.maxPrice);
            priceEmitted = true;
        }
        // If minPrice > maxPrice: drop both — no-op.
    } else if (entities.minPrice !== undefined) {
        params.minPrice = String(entities.minPrice);
        priceEmitted = true;
    } else if (entities.maxPrice !== undefined) {
        params.maxPrice = String(entities.maxPrice);
        priceEmitted = true;
    }

    // Currency: only emit when at least one price param was emitted.
    if (priceEmitted && entities.currency !== undefined) {
        params.currency = entities.currency;
    }

    // ── Rating ────────────────────────────────────────────────────────────────
    // Clamp to [0, 5]. If after clamping minRating > maxRating, drop maxRating.
    if (entities.minRating !== undefined || entities.maxRating !== undefined) {
        const clampedMin =
            entities.minRating === undefined
                ? undefined
                : Math.max(MIN_RATING, Math.min(MAX_RATING, entities.minRating));
        const clampedMax =
            entities.maxRating === undefined
                ? undefined
                : Math.max(MIN_RATING, Math.min(MAX_RATING, entities.maxRating));

        if (clampedMin !== undefined) {
            params.minRating = String(clampedMin);
        }
        if (clampedMax !== undefined) {
            // Drop maxRating if it's less than minRating after clamping.
            if (clampedMin === undefined || clampedMax >= clampedMin) {
                params.maxRating = String(clampedMax);
            }
        }
    }

    // ── Boolean amenity shortcuts ─────────────────────────────────────────────
    // Emitted as the string 'true' only — never native boolean.
    // Only set when the entity value is explicitly true (false/undefined → omit).
    if (entities.hasPool === true) {
        params.hasPool = 'true';
    }
    if (entities.hasWifi === true) {
        params.hasWifi = 'true';
    }
    if (entities.allowsPets === true) {
        params.allowsPets = 'true';
    }
    if (entities.hasParking === true) {
        params.hasParking = 'true';
    }

    // ── Amenities (resolved UUIDs from route handler) ─────────────────────────
    if (resolvedAmenityIds.length > 0) {
        params.amenities = [...resolvedAmenityIds];
    }

    // ── Features (resolved UUIDs from route handler) ──────────────────────────
    if (resolvedFeatureIds.length > 0) {
        params.features = [...resolvedFeatureIds];
    }

    // ── Availability dates ────────────────────────────────────────────────────
    // The model emits ISO date strings (YYYY-MM-DD); normalize to the date part
    // (first 10 chars) in case a time component slips in. ISO date strings sort
    // chronologically, so a lexicographic comparison is valid.
    // If checkOut <= checkIn, drop both.
    if (entities.checkIn !== undefined || entities.checkOut !== undefined) {
        const checkIn = entities.checkIn?.substring(0, 10);
        const checkOut = entities.checkOut?.substring(0, 10);

        if (checkIn !== undefined && checkOut !== undefined) {
            if (checkOut > checkIn) {
                params.checkIn = checkIn;
                params.checkOut = checkOut;
            }
            // If checkOut <= checkIn: drop both — no-op.
        } else if (checkIn !== undefined) {
            params.checkIn = checkIn;
        } else if (checkOut !== undefined) {
            params.checkOut = checkOut;
        }
    }

    return params;
}
