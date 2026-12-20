/**
 * Shared plumbing of the venue reservation routes (HOS-2275): turning a service
 * `Result` into either its data or the `ServiceError` the route layer answers.
 *
 * WHY `details` AND `reason` ARE BOTH CARRIED. The service refuses a business
 * rule with `code + details.reason + reason`; `handleRouteError` publishes
 * `details` for the stable reservation reasons only, and `reason` always. A
 * handler that rebuilt the error from `code` and `message` (as most siblings do)
 * would drop both and answer a bare 409 the web cannot tell apart.
 *
 * @module lib/venue-reservation-http
 */

import type { ServiceOutput } from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against; the package
// root yields a different class under the test resolver and `instanceof` fails.
import { ServiceError } from '@repo/service-core/types';

/**
 * Returns the data of a service result or throws its error, keeping the stable
 * `details.reason` and `reason` so the route answers them.
 *
 * @param params.result - What a `VenueReservationService` method returned.
 * @returns The `data` branch.
 * @throws {ServiceError} The `error` branch, with `details` and `reason` intact.
 */
export function unwrapReservationResult<T>({ result }: { readonly result: ServiceOutput<T> }): T {
    if (result.error) {
        throw new ServiceError(
            result.error.code,
            result.error.message,
            result.error.details,
            result.error.reason
        );
    }
    return result.data;
}
