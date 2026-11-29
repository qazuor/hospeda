/**
 * Monthly AI call-count helper for quota enforcement (SPEC-173 T-031).
 *
 * Provides a thin RO-RO wrapper that resolves the current Argentina calendar-month
 * range (HOS-2674 D-2) from a supplied `now` value and delegates the actual count query to
 * `countAiUsageForUserFeatureMonth` in the storage layer.
 *
 * **AC-4 compliance**: this module NEVER imports `@repo/db` directly. All DB
 * access is delegated to the `storage/` layer which is the ONLY sub-module
 * permitted to import `@repo/db`.
 *
 * **Quota counting decision (owner-approved T-031)**: only calls that
 * _delivered value_ count against a user's monthly quota.  Specifically,
 * only rows with `status IN ('success', 'fallback')` are counted:
 *
 * - `'success'`   — the primary provider responded; value was delivered.
 * - `'fallback'`  — a backup provider responded; value was still delivered.
 * - `'error'`     — the provider call failed; no value delivered → excluded.
 * - `'quota_exceeded'` — rejected before the call; no value delivered → excluded.
 * - `'ceiling_hit'`    — rejected before the call; no value delivered → excluded.
 * - `'kill_switch'`    — rejected before the call; no value delivered → excluded.
 *
 * Excluding failed/rejected rows means that transient provider errors and
 * quota-rejected attempts do NOT consume the user's monthly allowance.
 *
 * @module ai-core/usage/reporting/monthly-call-count
 */

import type { AiUsageQuotaKey } from '../../storage/index.js';
import { countAiUsageForUserFeatureMonth } from '../../storage/index.js';
import { getQuotaMonthRange } from './month-range.js';

// ---------------------------------------------------------------------------
// QUOTA_COUNT_STATUSES
// ---------------------------------------------------------------------------

/**
 * The `status` values that count against a user's monthly AI quota.
 *
 * Decision (owner-approved T-031): only successful deliveries consume quota.
 * Provider errors and rejected attempts are excluded. See module JSDoc for the
 * full rationale.
 */
const QUOTA_COUNT_STATUSES: readonly string[] = ['success', 'fallback'] as const;

// ---------------------------------------------------------------------------
// Input / Output
// ---------------------------------------------------------------------------

/**
 * Input for {@link getMonthlyCallCount}.
 */
export interface GetMonthlyCallCountInput {
    /**
     * UUID of the authenticated user whose monthly usage is being counted.
     */
    readonly userId: string;
    /**
     * AI features summed into the count (`feature IN (...)`), e.g.
     * `['text_improve']`, `['search']`, or the three chat features of the
     * tourist's single chat balance (HOS-2674 D-1). Non-empty by type.
     */
    readonly features: readonly [string, ...string[]];
    /**
     * The reference instant used to determine the current calendar month in Argentina time (HOS-2674 D-2).
     * Callers MUST pass `new Date()` in production; tests may pass a fixed date
     * for deterministic results.
     */
    readonly now: Date;
    /**
     * Column `userId` is matched against (HOS-2095). Default `'user'` (the
     * cost bearer). The listing chat's tourist-side quota passes
     * `'consumer'` so it counts the rows the tourist consumed on somebody
     * else's listing, never the rows billed to the tourist as an owner.
     */
    readonly keyedBy?: AiUsageQuotaKey;
}

// ---------------------------------------------------------------------------
// getMonthlyCallCount
// ---------------------------------------------------------------------------

/**
 * Returns the number of AI calls that delivered value for a given user and
 * feature during the current Argentina calendar month.
 *
 * "Delivered value" means `status IN ('success', 'fallback')`.  Provider
 * errors and rejected attempts (`quota_exceeded`, `ceiling_hit`,
 * `kill_switch`) are excluded — they do NOT count against quota.
 *
 * The calendar month is derived from `now` using {@link getQuotaMonthRange}:
 * the Argentina calendar month (owner decision HOS-2674 D-2, superseding the
 * calendar-month UTC decision of 2026-06-04 for quotas), NOT the billing-cycle
 * anniversary.
 *
 * @param input - {@link GetMonthlyCallCountInput}
 * @returns The number of quota-consuming calls in the current month (≥ 0).
 *
 * @example
 * ```ts
 * const count = await getMonthlyCallCount({
 *   userId: 'abc-123',
 *   features: ['text_improve'],
 *   now: new Date(),
 * });
 * // count === 7  →  user has made 7 text_improve calls this month
 * ```
 */
export async function getMonthlyCallCount(input: GetMonthlyCallCountInput): Promise<number> {
    const { userId, features, now, keyedBy } = input;

    const { monthStart, monthEnd } = getQuotaMonthRange({ now });

    return countAiUsageForUserFeatureMonth({
        userId,
        features,
        monthStart,
        monthEnd,
        statuses: QUOTA_COUNT_STATUSES,
        ...(keyedBy === undefined ? {} : { keyedBy })
    });
}
