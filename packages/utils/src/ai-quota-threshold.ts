/**
 * AI quota threshold helpers (HOS-2674).
 *
 * One definition of "near the limit", shared by the API (owner threshold
 * emails) and the web (near-limit counter style), so an email at 80% and a
 * highlighted counter at 80% always agree.
 *
 * @module ai-quota-threshold
 */

/** Fraction of a monthly AI quota at which it counts as "near the limit". */
export const AI_QUOTA_NEAR_LIMIT_RATIO = 0.8;

/**
 * The catalog's "unlimited" limit sentinel (the int4 maximum).
 *
 * Mirrors `UNLIMITED_LIMIT_VALUE` in `@repo/schemas`, which cannot be imported
 * here (`@repo/schemas` depends on `@repo/utils`). A test in `@repo/schemas`
 * asserts both values are equal.
 */
export const AI_QUOTA_UNLIMITED_LIMIT_VALUE = 2147483647;

/** A threshold crossed by a quota, or `null` when none. */
export type AiQuotaThreshold = 80 | 100 | null;

/** Input of {@link resolveAiQuotaThreshold}. */
export interface ResolveAiQuotaThresholdInput {
    /** Counted usage in the period. */
    readonly used: number;
    /** The effective monthly limit (the catalog sentinel means unlimited). */
    readonly limit: number;
}

/**
 * Returns the highest threshold that `used` has reached for `limit`.
 *
 * - An unlimited limit, a non-finite limit or a limit `<= 0` has no thresholds.
 * - `used >= limit` is the 100% threshold.
 * - `used >= ceil(0.8 * limit)` is the 80% threshold.
 *
 * @param input - {@link ResolveAiQuotaThresholdInput}
 * @returns `{ threshold }`: `100`, `80` or `null`.
 *
 * @example
 * ```ts
 * resolveAiQuotaThreshold({ used: 40, limit: 50 }); // { threshold: 80 }
 * resolveAiQuotaThreshold({ used: 50, limit: 50 }); // { threshold: 100 }
 * ```
 */
export function resolveAiQuotaThreshold({ used, limit }: ResolveAiQuotaThresholdInput): {
    readonly threshold: AiQuotaThreshold;
} {
    if (!Number.isFinite(limit) || limit <= 0 || limit >= AI_QUOTA_UNLIMITED_LIMIT_VALUE) {
        return { threshold: null };
    }
    if (used >= limit) return { threshold: 100 };
    if (used >= Math.ceil(AI_QUOTA_NEAR_LIMIT_RATIO * limit)) return { threshold: 80 };
    return { threshold: null };
}
