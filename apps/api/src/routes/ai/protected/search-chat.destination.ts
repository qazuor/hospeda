/**
 * Destination lookups shared by every conversational-search vertical
 * (moved verbatim out of `search-chat.ts` for HOS-3049, so the venue and
 * experience pipeline resolves a city exactly like the accommodation one).
 *
 * @module apps/api/routes/ai/protected/search-chat.destination
 */

import {
    and,
    buildPublicDestinationCondition,
    destinations,
    eq,
    getDb,
    safeIlike,
    sql
} from '@repo/db';
import { apiLogger } from '../../../utils/logger.js';

/**
 * Public-destination predicate shared by every destination lookup in this
 * route, so a destination the public cannot see is never resolvable —
 * whether it is reached by name (`resolveDestinationIdFromCity`) or by id
 * (`destinationRowExists`).
 *
 * It is `buildPublicDestinationCondition` from `@repo/db` (HOS-3188), the same
 * predicate every public destination read uses since HOS-3169: a destination
 * in moderation, hidden, draft, inactive, soft-deleted, or under a hidden
 * ancestor is excluded.
 *
 * @returns The SQL predicate for public destinations.
 */
export function publicActiveDestinationFilter() {
    return buildPublicDestinationCondition();
}

/**
 * Verifies a model-emitted `entities.destinationId` against the destinations
 * table (HOS-298).
 *
 * ## Why an id from the model needs verifying at all
 *
 * `entities.destinationId` has NO legitimate source. The extraction prompt
 * gives the model no destination-UUID allowlist — unlike `amenitySlugs` /
 * `featureSlugs`, which are constrained to a per-request list and then
 * re-resolved server-side, and unlike `city`, which gets this same DB
 * round-trip via {@link resolveDestinationIdFromCity}. The only DB-verified
 * destination the handler produces is `resolvedDestinationId`, and that one
 * goes to `params`, never back into `intent`. So every value the model puts in
 * this slot is invented; the nil UUID it emits as a "there is a destination, I
 * just do not know which" placeholder is merely the most reproducible one.
 * `isUsableEntityId` catches blank and nil, but
 * `123e4567-e89b-12d3-a456-426614174000` (the RFC 4122 example UUID) or a
 * v4-shaped `00000000-0000-4000-8000-000000000000` would sail through it with
 * the identical symptom: zero results for a constraint the user never
 * expressed, and a self-reinforcing filter set that keeps re-emitting it.
 *
 * Uses {@link publicActiveDestinationFilter} — the same predicate the city
 * lookup uses — so an id that names a hidden or deleted destination is treated
 * exactly like one that names nothing.
 *
 * Only called when the model actually emitted an id that survived the cheap
 * guard, so the common request pays nothing for it, and it runs inside the
 * handler's existing `Promise.all` alongside the amenity/feature/city lookups
 * rather than adding a serial round-trip.
 *
 * ## Fails CLOSED, never fatal (HOS-298 round 2)
 *
 * A rejection here used to propagate out of that `Promise.all` and out of the
 * handler, turning a transient destinations-table blip into a JSON 500 with no
 * SSE frames at all — on a turn that previously issued zero queries, and AFTER
 * the intent-extraction provider call had already been paid for. Every other
 * resolution step in this handler (nearby expansion, attraction, POI) is
 * explicitly non-fatal, so this one is too: the error is logged and the id is
 * treated as UNVERIFIED (dropped). Fail-closed rather than fail-open, because
 * the whole point of the check is that the slot has no legitimate source —
 * "the DB did not confirm it" and "the DB said no" must lead to the same
 * place, and the dropped-location path already has its own user-visible
 * signal (`locationCarryoverConflict`).
 *
 * @param destinationId - Candidate destination UUID emitted by the model.
 * @returns Whether a public, active destination row carries that id. `false`
 *   when the lookup itself failed.
 */
export async function destinationRowExists(destinationId: string): Promise<boolean> {
    try {
        const db = getDb();
        const rows = await db
            .select({ id: destinations.id })
            .from(destinations)
            .where(and(publicActiveDestinationFilter(), eq(destinations.id, destinationId)));
        return rows.length > 0;
    } catch (error) {
        apiLogger.warn(
            {
                destinationId,
                error: error instanceof Error ? error.message : String(error)
            },
            'search-chat: destinationId verification failed (non-fatal, id treated as unverified)'
        );
        return false;
    }
}

/**
 * Resolves a free-text city name to a known destination UUID (fix for the
 * "city falls back to free-text `q` search" bug).
 *
 * ## Why this exists
 *
 * `entities.city` (e.g. "Colón") previously always fell through to the `q`
 * free-text keyword param, which does an ILIKE against accommodation
 * name/description — almost never matching accommodations that are simply
 * LOCATED in that city. This resolves the city server-side against the
 * `destinations` table (mirrors `resolveAmenityIds` / `resolveFeatureIds`)
 * so the caller can pass a verified `destinationId` to the mapper instead.
 *
 * ## Matching strategy
 *
 * 1. Exact, case-insensitive match on `destinations.name`, scoped to public +
 *    active destinations (never resolves to a hidden/draft/deleted row).
 * 2. If no exact match, a `safeIlike` substring match on `destinations.name`
 *    (handles partial mentions or minor spelling variance) — first match wins.
 *
 * Returns `undefined` when no destination matches, in which case the caller
 * keeps the existing fallback to `q` (mapper priority: `destinationId` > geo
 * > `city`).
 *
 * Like its sibling {@link destinationRowExists}, a DB failure here is
 * NON-FATAL (HOS-298 round 2): both run unwrapped inside the handler's
 * `Promise.all`, so an unhandled rejection would take the whole turn down with
 * a JSON 500 and no SSE at all. Degrading to `undefined` lands on the already
 * documented "city could not be resolved" path instead.
 *
 * @param city - Raw city name extracted by the model (`entities.city`).
 * @returns The matching destination UUID, or `undefined` when no match is found
 *   (or when the lookup itself failed).
 */
export async function resolveDestinationIdFromCity(city: string): Promise<string | undefined> {
    const trimmedCity = city.trim();
    if (trimmedCity.length === 0) {
        return undefined;
    }

    try {
        const db = getDb();
        const publicActiveFilter = publicActiveDestinationFilter();

        // Priority 1: exact case-insensitive match on the destination name.
        const exactRows = await db
            .select({ id: destinations.id })
            .from(destinations)
            .where(
                and(publicActiveFilter, sql`LOWER(${destinations.name}) = LOWER(${trimmedCity})`)
            );
        if (exactRows[0]) {
            return exactRows[0].id;
        }

        // Priority 2: fuzzy substring match (handles partial or slightly varied
        // city mentions). safeIlike escapes '%', '_', and '\' metacharacters, so
        // it must always be used here instead of the raw drizzle helper.
        const fuzzyRows = await db
            .select({ id: destinations.id })
            .from(destinations)
            .where(and(publicActiveFilter, safeIlike(destinations.name, trimmedCity)));
        return fuzzyRows[0]?.id;
    } catch (error) {
        apiLogger.warn(
            {
                city: trimmedCity,
                error: error instanceof Error ? error.message : String(error)
            },
            'search-chat: city → destination resolution failed (non-fatal, falling back to keyword search)'
        );
        return undefined;
    }
}
