/**
 * The edit of an accommodation by its owner, shared by the `PATCH` and the `PUT` of the protected
 * tier (HOS-55).
 *
 * Both take a body that is looser than the rule of a common listing, because the family of the
 * listing is only known once the service reads its row under lock. The service is told that the body
 * breaks that rule, and its refusal is answered here with the shape the request validator gives it.
 *
 * @module utils/owner-accommodation-edit
 */
import {
    type Accommodation,
    AccommodationCommonOnlyEditHttpSchema,
    type AccommodationUpdateHttp,
    httpToDomainAccommodationUpdate
} from '@repo/schemas';
import { type AccommodationService, type Actor, UNIT_ONLY_VALUES_REASON } from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against (see sectionStates.ts).
import { ServiceError } from '@repo/service-core/types';
import { RefinedBodyValidationError } from './refined-body';
import { transformZodError } from './zod-error-transformer';

/** Input of {@link updateOwnAccommodation}. */
export interface UpdateOwnAccommodationInput {
    readonly service: Pick<AccommodationService, 'update'>;
    readonly actor: Actor;
    readonly id: string;
    /** The flat body, as the route validated it. */
    readonly body: AccommodationUpdateHttp;
}

/**
 * Saves the edit of an accommodation.
 *
 * @param input - {@link UpdateOwnAccommodationInput}
 * @returns The saved listing
 * @throws {ServiceError} What the service refused, with its details and reason
 */
export async function updateOwnAccommodation({
    service,
    actor,
    id,
    body
}: UpdateOwnAccommodationInput): Promise<Accommodation> {
    const { error: commonListingError } = AccommodationCommonOnlyEditHttpSchema.safeParse(body);
    const result = await service.update(actor, id, httpToDomainAccommodationUpdate(body), {
        hookState: {
            hasUnitOnlyValues: commonListingError !== undefined,
            isPriceCurrencyDefaulted: body.basePrice !== undefined && body.currency === undefined
        }
    });
    if (result.error) {
        if (commonListingError && result.error.reason === UNIT_ONLY_VALUES_REASON) {
            throw new RefinedBodyValidationError(transformZodError(commonListingError));
        }
        // The `reason` must travel too: it is what lets the editor tell a
        // DUPLICATE_LOCATION 409 (HOS-1810) from any other conflict.
        throw new ServiceError(
            result.error.code,
            result.error.message,
            result.error.details,
            result.error.reason
        );
    }
    return result.data;
}
