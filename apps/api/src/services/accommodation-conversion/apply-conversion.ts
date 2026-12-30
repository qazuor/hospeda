/**
 * Applies a conversion from a route (HOS-55, U13.13): it runs it again when it lost a race with
 * another write, and refreshes the cached pages once it is committed.
 *
 * @module services/accommodation-conversion/apply-conversion
 */
import type { SelectAccommodationConversion } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import {
    type Actor,
    type ApplyConversionStep,
    applyConversion,
    extractPostgresErrorCause
} from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against (see sectionStates.ts).
import { ServiceError } from '@repo/service-core/types';
import { describeErrorSafely } from '../../utils/describe-error-safely';
import { getConversionPorts } from '../../utils/listing-publication/conversion-ports';
import { apiLogger } from '../../utils/logger';
import { isDigestClash } from '../calendar-sync/calendar-duplicate-check';
import { withRetry } from '../feedback/retry';
import { refreshConvertedPages } from './refresh-converted-pages';

/** How many times a conversion is tried in one request. */
const MAX_ATTEMPTS = 3;

/** `error.reason` of a conversion that kept losing the race. Nothing changed: it can be repeated. */
export const CONVERSION_APPLY_BUSY_REASON = 'CONVERSION_APPLY_BUSY';

/**
 * Whether another write got in the way and the same conversion can be applied again: a deadlock, or
 * a calendar connected meanwhile. The next attempt reads that calendar, and refuses it by its name.
 */
function lostRace(error: unknown): boolean {
    return extractPostgresErrorCause(error)?.code === '40P01' || isDigestClash(error);
}

/**
 * Applies an accepted conversion and refreshes the pages of all its listings. Each attempt is a
 * whole new transaction. Once it is committed, no failure changes the answer.
 *
 * @param input.actor - Must carry `ACCOMMODATION_CONVERT`
 * @param input.conversionId - The conversion
 * @param input.steps - The steps; only a test gives others
 * @returns The conversion, applied
 * @throws {ServiceError} The refusal of `applyConversion`, or `SERVICE_UNAVAILABLE` with the reason
 *   {@link CONVERSION_APPLY_BUSY_REASON} when every attempt lost the race
 */
export async function applyConversionFromRoute({
    actor,
    conversionId,
    steps
}: {
    readonly actor: Actor;
    readonly conversionId: string;
    readonly steps?: readonly ApplyConversionStep[];
}): Promise<SelectAccommodationConversion> {
    let applied: SelectAccommodationConversion;
    try {
        applied = await withRetry({
            fn: () => applyConversion({ actor, conversionId }, getConversionPorts(), steps),
            maxRetries: MAX_ATTEMPTS,
            isRetriable: lostRace
        });
    } catch (error) {
        if (!lostRace(error)) throw error;
        apiLogger.warn(
            { conversionId, attempts: MAX_ATTEMPTS, cause: describeErrorSafely(error) },
            'A conversion was not applied: every attempt lost a race'
        );
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            'The conversion could not be applied now. Nothing changed: try again',
            undefined,
            CONVERSION_APPLY_BUSY_REASON
        );
    }
    await refreshConvertedPages({ conversion: applied });
    return applied;
}
