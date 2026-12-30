/**
 * The `family` slot of the conversational accommodation search (HOS-55, U6.4b):
 * complexes and hotels (`MULTI`), or common listings only (`SINGLE`).
 *
 * The values and the criterion are the ones of the public listing; nothing here
 * decides what a complex is. This module only answers when the slot may be used:
 *
 * - **There must be something to find.** Until a complex or hotel is published,
 *   `family=MULTI` matches nothing, so the prompt does not mention families and a
 *   `family` the model returns anyway is dropped. The search then works exactly
 *   as it did before. This asks the catalog and not the `accommodation-families`
 *   flag, because that flag only decides creating and converting: complexes that
 *   already exist stay searchable when it is switched off.
 * - **It must not be left over from the previous search**, see
 *   {@link resolveSearchFamily}.
 *
 * @module apps/api/routes/ai/protected/search-chat.family
 */

import type { SearchIntentEntities } from '@repo/schemas';
import { AccommodationService, type Actor } from '@repo/service-core';
import { apiLogger } from '../../../utils/logger.js';

/**
 * Words that ask for one place with several units, in any of the three languages:
 * "complejo", "complexo", "complex", or a description ("un predio con varias
 * cabañas", "several cabins", "várias cabanas").
 *
 * A wording missing here only widens the results: the filter is dropped, never added.
 */
const COMPLEX_WORDING =
    /comple[jx]|\bpredio|\b(?:varias|varios|v[aá]rias|v[aá]rios|several|multiple)\s+(?:caba|departament|apart|bungal|casa|unidad|cabin|house|unit)/i;

/**
 * Tells whether the public can find at least one complex or hotel, with the same
 * query as the listing. A failed read is logged and answered `false`: the search
 * goes on without the filter.
 *
 * @param input.actor - Who searches; the count only sees published listings for anyone.
 * @returns `true` when `family=MULTI` alone has results.
 */
export async function hasPublicMultiUnitListings({
    actor
}: {
    readonly actor: Actor;
}): Promise<boolean> {
    try {
        const service = new AccommodationService({ logger: apiLogger });
        const result = await service.count(actor, {
            family: 'MULTI',
            page: 1,
            pageSize: 1
        });
        if (result.error) {
            throw result.error;
        }
        return result.data.count > 0;
    } catch (error) {
        apiLogger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            'search-chat: could not tell whether there are complexes (non-fatal, family ignored)'
        );
        return false;
    }
}

/**
 * Removes the `family` slot when it cannot be trusted:
 *
 * - no complex or hotel is published, or
 * - the model declared a new search and still returned the family of the previous
 *   one, while the message asks for no complex. Left in, "hotel en Colón" after
 *   "complejo con pileta" would hide every common hotel.
 *
 * @param input.entities - Validated entities of this turn.
 * @param input.previousEntities - Entities of the previous turn, if any.
 * @param input.isNewSearch - What the model said about the turn; `undefined` when it said nothing.
 * @param input.message - The user message of this turn.
 * @param input.multiUnitAvailable - Answer of {@link hasPublicMultiUnitListings}.
 * @returns The entities without `family`, or the same reference when it stays.
 */
export function resolveSearchFamily({
    entities,
    previousEntities,
    isNewSearch,
    message,
    multiUnitAvailable
}: {
    readonly entities: SearchIntentEntities;
    readonly previousEntities: SearchIntentEntities | undefined;
    readonly isNewSearch: boolean | undefined;
    readonly message: string;
    readonly multiUnitAvailable: boolean;
}): SearchIntentEntities {
    if (entities.family === undefined) {
        return entities;
    }
    const isLeftover =
        isNewSearch === true &&
        entities.family === previousEntities?.family &&
        !COMPLEX_WORDING.test(message);
    if (multiUnitAvailable && !isLeftover) {
        return entities;
    }
    // The key is removed, not set to `undefined`: an own key counts as a filter downstream.
    const { family: _dropped, ...rest } = entities;
    return rest;
}
