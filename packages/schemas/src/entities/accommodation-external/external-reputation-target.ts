import { ExternalPlatformEnum } from '../../enums/index.js';

/** Listing verticals supported by external reputation. */
export type ReputationVertical = 'accommodation' | 'venue' | 'experience';

/** Identity of the parent listing (not the external link row). */
export interface ReputationTarget {
    readonly vertical: ReputationVertical;
    readonly listingId: string;
}

/** Platforms available to each listing vertical, shared by validation and the editor. */
export const REPUTATION_PLATFORMS: Record<ReputationVertical, readonly ExternalPlatformEnum[]> = {
    accommodation: Object.values(ExternalPlatformEnum),
    venue: [ExternalPlatformEnum.GOOGLE],
    experience: [ExternalPlatformEnum.GOOGLE]
};

/** Foreign key for each listing vertical. */
export const REPUTATION_FK = {
    accommodation: 'accommodationId',
    venue: 'venueId',
    experience: 'experienceId'
} as const satisfies Record<ReputationVertical, string>;

/** Read a parent identity from a persisted reputation or external link row. */
export function reputationTargetFromRow(
    row: Partial<Record<(typeof REPUTATION_FK)[ReputationVertical], string | null>>
): ReputationTarget {
    if (row.accommodationId) return { vertical: 'accommodation', listingId: row.accommodationId };
    if (row.venueId) return { vertical: 'venue', listingId: row.venueId };
    if (row.experienceId) return { vertical: 'experience', listingId: row.experienceId };
    throw new Error('External reputation row has no parent listing');
}
