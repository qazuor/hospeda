/**
 * What a private plan version gains when the PUBLIC plan it is based on grows
 * (HOS-2211, D45, "Public launches reach private plans"). Pure: it reads and
 * writes nothing, and it can only add or raise.
 */
import { getCatalogKey } from '@repo/schemas';
import {
    foldPrivatePlanComplements,
    type PrivatePlanComplementInput,
    type PrivatePlanValuesInput
} from '@repo/verticals';
import { privatePlanRejection } from './private-plan.errors.js';

/**
 * What a launch adds to a public plan or raises in it. Without a previous value
 * the key is new in the public plan. A key the launch removes is not listed.
 */
export interface PublicPlanChange {
    readonly entitlements: readonly {
        readonly key: string;
        /** `null` when the entitlement is not metered, so it has no cap. */
        readonly planQuota: number | null;
        readonly previousQuota?: number;
    }[];
    readonly limits: readonly {
        readonly key: string;
        readonly value: number;
        readonly previousValue?: number;
    }[];
}

/** One gain of the plan, with the value it stores: what the customer is told. */
export interface PrivatePlanAddition {
    readonly kind: 'FEATURE' | 'LIMIT';
    readonly key: string;
    /** `null` for a feature without a quota. */
    readonly value: number | null;
}

/** Rows to write on one private version so it follows the launch. */
export interface PrivatePlanAdditions {
    readonly inserts: {
        readonly entitlements: readonly {
            readonly key: string;
            readonly planQuota: number | null;
            /** Agreements have no trial: 0 when metered, `null` otherwise. */
            readonly trialQuota: 0 | null;
        }[];
        readonly limits: readonly { readonly key: string; readonly value: number }[];
    };
    readonly raises: {
        /** A `null` quota is written together with a `null` trial quota (extras 041). */
        readonly entitlements: readonly {
            readonly key: string;
            readonly planQuota: number | null;
        }[];
        readonly limits: readonly { readonly key: string; readonly value: number }[];
    };
    readonly additions: readonly PrivatePlanAddition[];
}

/**
 * The own value after the launch. An own value below the old public one was
 * lowered on purpose, and a key new in the public plan that the private one
 * already had was set by staff: neither moves.
 */
function nextOwnValue({
    own,
    next,
    previous
}: {
    readonly own: number | undefined;
    readonly next: number;
    readonly previous: number | undefined;
}): number {
    if (own === undefined) return next;
    if (previous === undefined) return own;
    return own >= previous && own < next ? next : own;
}

const quotaToNumber = (quota: number | null): number => quota ?? Number.POSITIVE_INFINITY;
const numberToQuota = (value: number): number | null => (Number.isFinite(value) ? value : null);

/** A key counted over the trial window belongs only to a trial plan, never to a private one. */
const isTrialOnly = (key: string): boolean =>
    getCatalogKey({ key })?.countingWindow === 'trial_period';

/** Folds as a private plan write does; a finite sum never becomes "unlimited" silently. */
function fold(values: PrivatePlanValuesInput) {
    const folded = foldPrivatePlanComplements(values);
    if (!folded.ok) {
        throw privatePlanRejection({
            reason: 'PRIVATE_PLAN_INVALID_VALUES',
            message: `The complements cannot be folded again: ${folded.reason} ${folded.key ?? folded.addonVersionId ?? ''}`
        });
    }
    return folded;
}

/**
 * Resolves what one private version gains from a public launch.
 *
 * The rules compare the plan's OWN values, because the stored ones already
 * include its complements; the result is folded again and compared with what is
 * stored, so a change that leaves a stored value as it was is not an addition.
 * Applying the same launch twice adds nothing the second time.
 *
 * @param input.own - Values without complements, as `deriveOwnValues` returns them
 * @param input.complements - The version's complements with their effects
 * @param input.change - What the launch adds to the public plan or raises in it
 * @throws ServiceError `PRIVATE_PLAN_INVALID_VALUES` when a finite sum reaches "unlimited"
 */
export function resolvePrivatePlanAdditions(input: {
    readonly own: Pick<PrivatePlanValuesInput, 'entitlements' | 'limits'>;
    readonly complements: readonly PrivatePlanComplementInput[];
    readonly change: PublicPlanChange;
}): PrivatePlanAdditions {
    const { complements, change } = input;
    const ownQuotas = new Map(input.own.entitlements.map((row) => [row.key, row.planQuota]));
    const ownLimits = new Map(input.own.limits.map((row) => [row.key, row.value]));
    const before = fold({
        entitlements: [...ownQuotas].map(([key, planQuota]) => ({ key, planQuota })),
        limits: [...ownLimits].map(([key, value]) => ({ key, value })),
        complements
    });

    for (const { key, planQuota, previousQuota } of change.entitlements) {
        const own = ownQuotas.get(key);
        const next = nextOwnValue({
            own: own === undefined ? undefined : quotaToNumber(own),
            next: quotaToNumber(planQuota),
            previous: previousQuota
        });
        ownQuotas.set(key, numberToQuota(next));
    }
    for (const { key, value, previousValue } of change.limits) {
        if (isTrialOnly(key)) continue;
        ownLimits.set(
            key,
            nextOwnValue({ own: ownLimits.get(key), next: value, previous: previousValue })
        );
    }

    const after = fold({
        entitlements: [...ownQuotas].map(([key, planQuota]) => ({ key, planQuota })),
        limits: [...ownLimits].map(([key, value]) => ({ key, value })),
        complements
    });
    const storedQuotas = new Map(before.entitlements.map((row) => [row.key, row.planQuota]));
    const storedLimits = new Map(before.limits.map((row) => [row.key, row.value]));
    const newEntitlements = after.entitlements.filter(({ key }) => !storedQuotas.has(key));
    const raisedEntitlements = after.entitlements.filter(({ key, planQuota }) => {
        const stored = storedQuotas.get(key);
        return stored !== undefined && quotaToNumber(planQuota) > quotaToNumber(stored);
    });
    const newLimits = after.limits.filter(({ key }) => !storedLimits.has(key));
    const raisedLimits = after.limits.filter(({ key, value }) => {
        const stored = storedLimits.get(key);
        return stored !== undefined && value > stored;
    });

    return {
        inserts: {
            entitlements: newEntitlements.map(({ key, planQuota }) => ({
                key,
                planQuota,
                trialQuota: planQuota === null ? null : 0
            })),
            limits: newLimits
        },
        raises: {
            entitlements: raisedEntitlements.map(({ key, planQuota }) => ({ key, planQuota })),
            limits: raisedLimits
        },
        additions: [
            ...[...newEntitlements, ...raisedEntitlements].map(({ key, planQuota }) => ({
                kind: 'FEATURE' as const,
                key,
                value: planQuota
            })),
            ...[...newLimits, ...raisedLimits].map(({ key, value }) => ({
                kind: 'LIMIT' as const,
                key,
                value
            }))
        ]
    };
}
