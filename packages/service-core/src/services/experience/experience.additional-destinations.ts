/**
 * @file experience.additional-destinations.ts
 * @description Validation and persistence of an experience's ADDITIONAL
 * destinations (HOS-2640). Lives outside `experience.service.ts` to keep that
 * file from growing.
 *
 * The primary destination is `experiences.destination_id`; a DB trigger mirrors
 * it into `r_experience_destination`. This module only validates and replaces
 * the non-primary rows, and enforces the cap of 5 destinations in total before
 * the DB trigger has to.
 */

import {
    type DrizzleClient,
    type ExperienceAdditionalDestination,
    experienceDestinationModel
} from '@repo/db';
import { EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/**
 * Validates the additional destination ids of a write.
 *
 * @param params.primaryDestinationId - The primary destination the experience will have after the write.
 * @param params.ids - The requested additional destination ids.
 * @param params.tx - Optional transaction client.
 * @throws {ServiceError} VALIDATION_ERROR when over the cap, duplicated, equal to the primary, or not a live CITY destination.
 */
export async function assertAdditionalDestinations({
    primaryDestinationId,
    ids,
    tx
}: {
    readonly primaryDestinationId: string | null | undefined;
    readonly ids: readonly string[];
    readonly tx?: DrizzleClient;
}): Promise<void> {
    if (ids.length > EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'additionalDestinationIds: zodError.experience.additionalDestinationIds.tooMany'
        );
    }
    if (new Set(ids).size !== ids.length) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'additionalDestinationIds: zodError.experience.additionalDestinationIds.duplicated'
        );
    }
    if (primaryDestinationId && ids.includes(primaryDestinationId)) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'additionalDestinationIds: the primary destination cannot also be an additional one'
        );
    }
    const valid = new Set(
        await experienceDestinationModel.findCityDestinationIds({ destinationIds: ids, tx })
    );
    const missing = ids.filter((id) => !valid.has(id));
    if (missing.length > 0) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            `additionalDestinationIds: not a live CITY destination: ${missing.join(', ')}`
        );
    }
}

/**
 * Replaces the additional destinations of an experience inside the caller's transaction.
 *
 * @param params.experienceId - Experience to update.
 * @param params.ids - The full desired additional set.
 * @param params.tx - Active transaction (required).
 * @throws {ServiceError} INTERNAL_ERROR when no transaction is active.
 */
export async function syncAdditionalDestinations({
    experienceId,
    ids,
    tx
}: {
    readonly experienceId: string;
    readonly ids: readonly string[];
    readonly tx: DrizzleClient | undefined;
}): Promise<void> {
    if (!tx) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Additional destination sync requires an active transaction; wrap the write in withServiceTransaction'
        );
    }
    await experienceDestinationModel.replaceAdditional({ experienceId, destinationIds: ids, tx });
}

/**
 * Reads the additional destinations of one experience (protected and admin reads).
 *
 * @param experienceId - Experience to read.
 * @returns Additional destinations ordered by name.
 */
export async function loadAdditionalDestinations(
    experienceId: string
): Promise<ExperienceAdditionalDestination[]> {
    const map = await experienceDestinationModel.findAdditionalByExperienceIds({
        experienceIds: [experienceId]
    });
    return map.get(experienceId) ?? [];
}
