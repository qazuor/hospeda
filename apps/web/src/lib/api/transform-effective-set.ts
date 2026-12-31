/**
 * @file transform-effective-set.ts
 * @description The effective set as the browser reads it. It is apart from `transforms.ts` because
 * the main menu needs it on every page, and would drag every card transform and its texts along.
 */

import type { ProtectedEffectiveSetResponse } from '@repo/schemas';

/**
 * Converts the JSON-safe effective-set response to numeric client values,
 * including the optional pre-trial DRAFT photo caps (HOS-1721).
 */
export function transformProtectedEffectiveSet(raw: ProtectedEffectiveSetResponse): Omit<
    ProtectedEffectiveSetResponse,
    'entitlements' | 'limits' | 'preTrialDraftLimits'
> & {
    readonly entitlements: Readonly<Record<string, number>>;
    readonly limits: Readonly<Record<string, number>>;
    readonly preTrialDraftLimits?: Readonly<Record<string, number>>;
} {
    const decode = (values: Readonly<Record<string, number | 'Infinity'>>) =>
        Object.fromEntries(
            Object.entries(values).map(([key, value]) => [
                key,
                value === 'Infinity' ? Number.POSITIVE_INFINITY : value
            ])
        );
    const { preTrialDraftLimits, ...rest } = raw;
    return {
        ...rest,
        entitlements: decode(raw.entitlements),
        limits: decode(raw.limits),
        ...(preTrialDraftLimits ? { preTrialDraftLimits: decode(preTrialDraftLimits) } : {})
    };
}
