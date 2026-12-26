import type { CommercialProposalOptions, VerticalEnum } from '@repo/schemas';
import type { ProposalNumber } from './proposal-form-numbers';

type VerticalOption = CommercialProposalOptions['verticals'][number];
type PlanOption = VerticalOption['plans'][number];

/** Editable entitlement in a proposal line. */
export interface ProposalFormEntitlement {
    readonly key: string;
    readonly quota: ProposalNumber | null;
}

/** Editable limit in a proposal line. */
export interface ProposalFormLimit {
    readonly key: string;
    readonly value: ProposalNumber;
}

/** Editable complement in a proposal line. */
export interface ProposalFormComplement {
    readonly addonVersionId: string;
    readonly quantity: ProposalNumber;
}

/** One editable vertical in the proposal builder. */
export interface ProposalFormLine {
    readonly vertical: VerticalEnum;
    readonly planVersionId: string | null;
    readonly entitlements: readonly ProposalFormEntitlement[];
    readonly limits: readonly ProposalFormLimit[];
    readonly complements: readonly ProposalFormComplement[];
    readonly baseEntitlements: readonly ProposalFormEntitlement[];
    readonly baseLimits: readonly ProposalFormLimit[];
    readonly suggested: boolean;
    readonly disabledEntitlements?: readonly ProposalFormEntitlement[];
    /** A missing historical plan cannot be reconstructed from its adjusted snapshot. */
    readonly baseUnavailable?: boolean;
    readonly savedAdjusted?: boolean;
}

const copyEntitlements = ({ plan }: { readonly plan: PlanOption }) =>
    plan.entitlements.map(({ key, quota }) => ({ key, quota }));

const copyLimits = ({ plan }: { readonly plan: PlanOption }) =>
    plan.limits.map(({ key, value }) => ({ key, value }));

/** Creates a line without selecting a commercial plan. */
export function createUnselectedLine({
    vertical,
    suggested = false
}: {
    readonly vertical: VerticalEnum;
    readonly suggested?: boolean;
}): ProposalFormLine {
    return {
        vertical,
        planVersionId: null,
        entitlements: [],
        limits: [],
        complements: [],
        baseEntitlements: [],
        baseLimits: [],
        suggested
    };
}

/** Loads a plan's commercial values into a line and clears prior adjustments. */
export function lineWithPlan({
    line,
    plan
}: {
    readonly line: ProposalFormLine;
    readonly plan: PlanOption;
}): ProposalFormLine {
    const entitlements = copyEntitlements({ plan });
    const limits = copyLimits({ plan });
    return {
        ...line,
        planVersionId: plan.planVersionId,
        entitlements,
        limits,
        complements: [],
        baseEntitlements: entitlements,
        baseLimits: limits,
        disabledEntitlements: [],
        baseUnavailable: false,
        savedAdjusted: false,
        suggested: false
    };
}

const sameEntitlements = (
    left: readonly ProposalFormEntitlement[],
    right: readonly ProposalFormEntitlement[]
) =>
    left.length === right.length &&
    left.every((entry) =>
        right.some(({ key, quota }) => key === entry.key && quota === entry.quota)
    );

const sameLimits = (left: readonly ProposalFormLimit[], right: readonly ProposalFormLimit[]) =>
    left.length === right.length &&
    left.every((entry) =>
        right.some(({ key, value }) => key === entry.key && value === entry.value)
    );

/** Whether the effective line differs from the selected plan. */
export function isProposalLineAdjusted({ line }: { readonly line: ProposalFormLine }): boolean {
    return (
        Boolean(line.baseUnavailable && line.savedAdjusted) ||
        !sameEntitlements(line.entitlements, line.baseEntitlements) ||
        !sameLimits(line.limits, line.baseLimits)
    );
}

/** Finds the builder catalog entry for a vertical. */
export function findVerticalOption({
    options,
    vertical
}: {
    readonly options: CommercialProposalOptions;
    readonly vertical: VerticalEnum;
}): VerticalOption | undefined {
    return options.verticals.find((entry) => entry.vertical === vertical);
}

/** Finds a plan by immutable version id inside one vertical. */
export function findPlanOption({
    options,
    vertical,
    planVersionId
}: {
    readonly options: CommercialProposalOptions;
    readonly vertical: VerticalEnum;
    readonly planVersionId: string;
}): PlanOption | undefined {
    return findVerticalOption({ options, vertical })?.plans.find(
        (plan) => plan.planVersionId === planVersionId
    );
}
