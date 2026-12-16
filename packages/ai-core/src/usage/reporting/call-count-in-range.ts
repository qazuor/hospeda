/**
 * Range call-count helper for quota enforcement (HOS-2783 spec 6.4).
 *
 * The generic counter receives a RANGE instead of computing the calendar month
 * inside, so a caller whose limit key declares another counting window can count
 * over it. {@link getMonthlyCallCount} stays as the calendar-month wrapper the AI
 * quota gates use.
 *
 * AC-4 compliance: never imports `@repo/db`; all DB access goes through `storage/`.
 *
 * @module ai-core/usage/reporting/call-count-in-range
 */

import type { AiUsageQuotaKey, CountAiUsageForUserFeatureMonthInput } from '../../storage/index.js';
import { countAiUsageForUserFeatureMonth } from '../../storage/index.js';

/**
 * The `status` values that count against a quota: only calls that delivered value
 * (owner decision SPEC-173 T-031). See `monthly-call-count.ts` for the rationale.
 */
export const QUOTA_COUNT_STATUSES: readonly string[] = ['success', 'fallback'] as const;

/** Thrown when a count range is empty or inverted (`from >= to`). */
export class InvalidCountRangeError extends Error {
    constructor(input: { readonly from: Date; readonly to: Date }) {
        super(
            `Invalid count range: from (${input.from.toISOString()}) must be before to (${input.to.toISOString()})`
        );
        this.name = 'InvalidCountRangeError';
    }
}

/** Input for {@link getCallCountInRange}. */
export interface GetCallCountInRangeInput {
    /** UUID of the user whose usage is counted. */
    readonly userId: string;
    /** AI features summed into the count (`feature IN (...)`). Non-empty by type. */
    readonly features: readonly [string, ...string[]];
    /** The half-open range: `from` inclusive, `to` exclusive. */
    readonly range: { readonly from: Date; readonly to: Date };
    /** Column `userId` is matched against (HOS-2095); default `'user'`. */
    readonly keyedBy?: AiUsageQuotaKey;
    /** Transaction for a quota check that also reserves a unit. */
    readonly tx?: CountAiUsageForUserFeatureMonthInput['tx'];
}

/**
 * Returns the number of AI calls that delivered value (`status IN ('success',
 * 'fallback')`) for a user and features inside `[range.from, range.to)`.
 *
 * @param input - {@link GetCallCountInRangeInput}
 * @returns The number of quota-consuming calls in the range (≥ 0).
 * @throws {InvalidCountRangeError} When `range.from >= range.to`.
 */
export async function getCallCountInRange(input: GetCallCountInRangeInput): Promise<number> {
    const { userId, features, range, keyedBy, tx } = input;
    if (range.from.getTime() >= range.to.getTime()) {
        throw new InvalidCountRangeError({ from: range.from, to: range.to });
    }
    return countAiUsageForUserFeatureMonth({
        userId,
        features,
        monthStart: range.from,
        monthEnd: range.to,
        statuses: QUOTA_COUNT_STATUSES,
        ...(keyedBy === undefined ? {} : { keyedBy }),
        ...(tx === undefined ? {} : { tx })
    });
}
