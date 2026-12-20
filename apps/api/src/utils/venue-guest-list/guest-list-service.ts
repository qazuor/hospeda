/**
 * Shared service instance and result helper of the venue guest list routes (HOS-2274).
 *
 * The notifier is resolved lazily through the registry, so the notifications
 * phase can install it at boot after this module was imported.
 *
 * @module utils/venue-guest-list/guest-list-service
 */
import { VenueGuestListService } from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against (see brochure.ts).
import { ServiceError } from '@repo/service-core/types';
import { apiLogger } from '../logger';
import { getVenueGuestListNotifier } from './notifier-registry';

/** The one service the guest list routes share. */
export const venueGuestListService = new VenueGuestListService({
    logger: apiLogger,
    notifier: getVenueGuestListNotifier
});

/**
 * Unwraps a service output: returns the data or throws the {@link ServiceError}
 * the route factory turns into the contract's status, code and `reason`.
 */
export function unwrapGuestListResult<T>(result: {
    readonly data?: T;
    readonly error?: {
        readonly code: ConstructorParameters<typeof ServiceError>[0];
        readonly message: string;
        readonly details?: unknown;
        readonly reason?: string;
    };
}): T {
    if (result.error) {
        throw new ServiceError(
            result.error.code,
            result.error.message,
            result.error.details,
            result.error.reason
        );
    }
    return result.data as T;
}
