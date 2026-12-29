/**
 * The yearly season of an experience is a pair (HOS-1040): both bounds or
 * neither. Half of one breaks the `experiences_season_chk` DB CHECK, which
 * would surface as a 500 instead of a validation error.
 *
 * @module experience/season
 */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/**
 * Refuses a write that carries half a season. Valid: neither bound sent, both
 * sent with a value, or both sent as `null` (clears the season).
 *
 * @throws {ServiceError} `VALIDATION_ERROR` otherwise.
 */
export function assertSeasonPair({
    seasonStart,
    seasonEnd
}: {
    readonly seasonStart?: string | null;
    readonly seasonEnd?: string | null;
}): void {
    if (seasonStart === undefined && seasonEnd === undefined) return;
    if (
        seasonStart === undefined ||
        seasonEnd === undefined ||
        (seasonStart === null) !== (seasonEnd === null)
    ) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Validation failed: seasonStart: zodError.experience.season.pair'
        );
    }
}
