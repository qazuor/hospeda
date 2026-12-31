/**
 * The switch of the multi-unit accommodation program (HOS-55).
 *
 * @module services/accommodation-unit/accommodation-families-flag
 */
import { ACCOMMODATION_FAMILIES_FLAG_KEY } from '@repo/schemas';
import { FeatureFlagService } from '../feature-flags/feature-flags.service';

/** Input of {@link canUseAccommodationFamilies}. */
export interface CanUseAccommodationFamiliesInput {
    /** The account that wants to create or convert a listing. */
    readonly userId: string;
}

/** The part of the flag service this check needs. */
export type FlagEvaluator = Pick<FeatureFlagService, 'evaluateFlag'>;

/**
 * Tells whether an account can CREATE a complex or hotel, or CONVERT a listing
 * into one. The flag registry declares it off, so without its row the answer is `false`.
 *
 * **Rule for the whole program: the flag decides only creating and converting.**
 * Reads, calendar sync, search, billing and the reconciler never ask it, so
 * switching it off leaves the complexes and hotels that already exist working.
 *
 * The flag is kept in memory per process for up to a minute, so a change takes
 * that long to be seen. When it cannot be read the last known value answers, or `false`.
 *
 * @param input - {@link CanUseAccommodationFamiliesInput}
 * @param flags - Flag evaluator; injected by tests
 * @returns `true` when the account can create or convert complexes and hotels
 */
export async function canUseAccommodationFamilies(
    { userId }: CanUseAccommodationFamiliesInput,
    flags: FlagEvaluator = new FeatureFlagService()
): Promise<boolean> {
    return flags.evaluateFlag(ACCOMMODATION_FAMILIES_FLAG_KEY, { userId });
}
