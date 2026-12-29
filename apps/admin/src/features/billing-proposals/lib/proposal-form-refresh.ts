import type { CommercialProposalLine, CommercialProposalOptions } from '@repo/schemas';
import type { ProposalFormLine } from './proposal-form-line';

/** The confirmation and refresh share the same complement migration plan. */
export function getComplementRefresh({
    line,
    storedComplements,
    options
}: {
    readonly line: ProposalFormLine;
    readonly storedComplements: CommercialProposalLine['complements'];
    readonly options: CommercialProposalOptions;
}) {
    const catalog =
        options.verticals.find((entry) => entry.vertical === line.vertical)?.complements ?? [];
    const complements = new Map<string, ProposalFormLine['complements'][number]>();
    const changes: {
        id: string;
        name: string;
        action: 'update' | 'remove';
        quantity: ProposalFormLine['complements'][number]['quantity'];
    }[] = [];
    for (const entry of line.complements) {
        const old = storedComplements.find((item) => item.addonVersionId === entry.addonVersionId);
        const current = catalog.find(
            (item) => item.addonVersionId === entry.addonVersionId || item.addonId === old?.addonId
        );
        if (current) {
            const updated = current.addonVersionId !== entry.addonVersionId;
            // Preserve the historical row's quantity when a newer version was also selected.
            if (updated || !complements.has(current.addonVersionId))
                complements.set(current.addonVersionId, {
                    ...entry,
                    addonVersionId: current.addonVersionId
                });
            if (updated)
                changes.push({
                    id: entry.addonVersionId,
                    name: old?.name ?? current.name,
                    action: 'update',
                    quantity: entry.quantity
                });
        } else {
            changes.push({
                id: entry.addonVersionId,
                name: old?.name ?? '',
                action: 'remove',
                quantity: entry.quantity
            });
        }
    }
    return { complements: [...complements.values()], changes };
}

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
    if (!plan || !vertical || storedBase.unavailable) return line;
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
        entitlements: merge(line.entitlements, storedBase.entitlements, plan.entitlements),
        limits: merge(line.limits, storedBase.limits, plan.limits),
        complements: getComplementRefresh({
            line,
            storedComplements: storedBase.complements,
            options
        }).complements,
        baseEntitlements: plan.entitlements,
        baseLimits: plan.limits,
        baseUnavailable: false,
        savedAdjusted: false
    };
}
