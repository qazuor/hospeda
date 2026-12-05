import type { AiUsageStats } from '@repo/schemas';

/**
 * Sums token usage across the steps of a `runAgent` loop (HOS-2185).
 *
 * SDK-free so both the stub provider and the Vercel adapters can use it.
 *
 * @param input - The per-step usage entries to add up.
 * @returns The summed usage; all zeros for an empty list.
 *
 * @example
 * ```ts
 * sumUsage({ usages: [{ promptTokens: 1, completionTokens: 2, totalTokens: 3 }] });
 * // { promptTokens: 1, completionTokens: 2, totalTokens: 3 }
 * ```
 */
export function sumUsage(input: { readonly usages: readonly AiUsageStats[] }): AiUsageStats {
    return input.usages.reduce<AiUsageStats>(
        (total, usage) => ({
            promptTokens: total.promptTokens + usage.promptTokens,
            completionTokens: total.completionTokens + usage.completionTokens,
            totalTokens: total.totalTokens + usage.totalTokens
        }),
        { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
    );
}
