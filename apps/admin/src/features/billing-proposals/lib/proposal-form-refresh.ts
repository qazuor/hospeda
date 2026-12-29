import type { CommercialProposalLine, CommercialProposalOptions } from '@repo/schemas';
import type { ProposalFormLine } from './proposal-form-line';

/** Historical identity and unadjusted values used for a three-way catalog refresh. */
export interface ProposalStoredBase {
    readonly planId: string;
    readonly entitlements: ProposalFormLine['entitlements'];
    readonly limits: ProposalFormLine['limits'];
    readonly complements: CommercialProposalLine['complements'];
    readonly unavailable?: boolean;
}

/** Refreshes untouched fields only; explicit zeroes, blanks and removals remain adjustments. */
export function refreshLineFromCatalog({
    line,
    storedBase,
    options
}: {
    readonly line: ProposalFormLine;
    readonly storedBase: ProposalStoredBase;
    readonly options: CommercialProposalOptions;
}): ProposalFormLine {
    const vertical = options.verticals.find((entry) => entry.vertical === line.vertical);
    const plan = vertical?.plans.find((entry) => entry.planId === storedBase.planId);
    if (!plan || !vertical) return line;
    const merge = <T extends { readonly key: string }>(
        current: readonly T[],
        base: readonly T[],
        next: readonly T[]
    ) => {
        const keys = new Set([...current, ...base, ...next].map(({ key }) => key));
        return [...keys].flatMap((key) => {
            const value = current.find((entry) => entry.key === key);
            const before = base.find((entry) => entry.key === key);
            const chosen =
                JSON.stringify(value) === JSON.stringify(before)
                    ? next.find((entry) => entry.key === key)
                    : value;
            return chosen ? [chosen] : [];
        });
    };
    return {
        ...line,
        planVersionId: plan.planVersionId,
        entitlements: storedBase.unavailable
            ? line.entitlements
            : merge(line.entitlements, storedBase.entitlements, plan.entitlements),
        limits: storedBase.unavailable
            ? line.limits
            : merge(line.limits, storedBase.limits, plan.limits),
        complements: line.complements.flatMap((entry) => {
            const old = storedBase.complements.find(
                (item) => item.addonVersionId === entry.addonVersionId
            );
            const current = vertical.complements.find(
                (item) =>
                    item.addonVersionId === entry.addonVersionId || item.addonId === old?.addonId
            );
            return current ? [{ ...entry, addonVersionId: current.addonVersionId }] : [];
        }),
        baseEntitlements: plan.entitlements,
        baseLimits: plan.limits,
        baseUnavailable: false,
        savedAdjusted: false
    };
}
