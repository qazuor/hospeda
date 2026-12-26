import type {
    CommercialProposalCreateInput,
    CommercialProposalDetail,
    CommercialProposalOptions,
    CommercialProposalVersion
} from '@repo/schemas';
import { getProposalFormBlockers, type ProposalForm, parseAmountMinor } from './proposal-form';
import { findPlanOption, type ProposalFormLine } from './proposal-form-line';

const formLineFromVersion = ({
    line,
    options
}: {
    readonly line: CommercialProposalVersion['content']['lines'][number];
    readonly options: CommercialProposalOptions;
}): ProposalFormLine => {
    const plan = findPlanOption({
        options,
        vertical: line.vertical,
        planVersionId: line.planVersionId
    });
    const baseEntitlements =
        plan?.entitlements.map(({ key, quota }) => ({ key, quota })) ??
        line.entitlements.map(({ key, quota }) => ({ key, quota }));
    const baseLimits =
        plan?.limits.map(({ key, value }) => ({ key, value })) ??
        line.limits.map(({ key, value }) => ({ key, value }));
    return {
        vertical: line.vertical,
        planVersionId: line.planVersionId,
        entitlements: line.entitlements.map(({ key, quota }) => ({ key, quota })),
        limits: line.limits.map(({ key, value }) => ({ key, value })),
        complements: line.complements.map(({ addonVersionId, quantity }) => ({
            addonVersionId,
            quantity
        })),
        baseEntitlements,
        baseLimits,
        suggested: false
    };
};

/** Maps a stored draft or issued version to builder state without adding suggestions. */
export function proposalFormFromDetail({
    detail,
    options,
    version = detail.versions[detail.versions.length - 1]
}: {
    readonly detail: CommercialProposalDetail;
    readonly options: CommercialProposalOptions;
    readonly version?: CommercialProposalVersion;
}): ProposalForm {
    if (!version) throw new Error('A commercial proposal detail must contain a version');
    return {
        recipientName: version.recipientName,
        recipientEmail: version.recipientEmail,
        recipientCompany: version.recipientCompany ?? '',
        linkedUserId: detail.linkedUserId,
        locale: version.locale,
        lines: version.content.lines.map((line) => formLineFromVersion({ line, options })),
        items: version.content.items,
        amount: (version.amountMinor / 100).toFixed(2),
        cycle: version.cycle,
        paymentMethod: version.paymentMethod,
        validityDays: version.validityDays,
        conditionsText: version.conditionsText,
        conditions: 'keep'
    };
}

/** Serializes builder state to the strict create-draft API body. */
export function toDraftInput({
    form
}: {
    readonly form: ProposalForm;
}): CommercialProposalCreateInput {
    const blockers = getProposalFormBlockers({ form });
    if (blockers.length > 0) throw new Error(`Proposal form has blockers: ${blockers.join(', ')}`);
    const amountMinor = parseAmountMinor({ amount: form.amount });
    if (amountMinor === null) throw new Error('Proposal amount is invalid');
    return {
        recipientName: form.recipientName,
        recipientEmail: form.recipientEmail,
        recipientCompany: form.recipientCompany || null,
        ...(form.linkedUserId ? { linkedUserId: form.linkedUserId } : {}),
        locale: form.locale,
        lines: form.lines.map((line) => ({
            vertical: line.vertical,
            planVersionId: line.planVersionId as string,
            entitlements: line.entitlements.map(({ key, quota }) => ({ key, quota })),
            limits: line.limits.map(({ key, value }) => ({ key, value })),
            complements: line.complements.map(({ addonVersionId, quantity }) => ({
                addonVersionId,
                quantity
            }))
        })),
        items: [...form.items],
        amountMinor,
        cycle: form.cycle,
        paymentMethod: form.paymentMethod,
        validityDays: form.validityDays,
        conditions: form.conditions
    };
}
