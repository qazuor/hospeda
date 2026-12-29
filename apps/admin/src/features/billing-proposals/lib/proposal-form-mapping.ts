import type {
    CommercialProposalCreateInput,
    CommercialProposalDetail,
    CommercialProposalDraftInput,
    CommercialProposalDraftUpdateInput,
    CommercialProposalOptions,
    CommercialProposalVersion
} from '@repo/schemas';
import { getProposalFormBlockers, type ProposalForm, parseAmountMinor } from './proposal-form';
import { findPlanOption, type ProposalFormLine } from './proposal-form-line';
import { ProposalFormValidationError, requireProposalNumber } from './proposal-form-numbers';

const formLineFromVersion = ({
    line,
    base
}: {
    readonly line: CommercialProposalVersion['content']['lines'][number];
    readonly base: NonNullable<CommercialProposalDetail['draftLineBases']>[number];
}): ProposalFormLine => {
    const baseEntitlements =
        base?.entitlements.map(({ key, quota }) => ({ key, quota })) ??
        line.entitlements.map(({ key, quota }) => ({ key, quota }));
    const baseLimits =
        base?.limits.map(({ key, value }) => ({ key, value })) ??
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
        baseUnavailable: base === null,
        savedAdjusted: line.adjusted,
        suggested: false
    };
};

/** Maps a stored draft or issued version to builder state without adding suggestions. */
export function proposalFormFromDetail({
    detail,
    options,
    version = detail.versions.reduce<CommercialProposalVersion | undefined>(
        (latest, candidate) =>
            !latest || candidate.versionNumber > latest.versionNumber ? candidate : latest,
        undefined
    )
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
        lines: version.content.lines.map((line, index) => {
            const base =
                version.status === 'DRAFT'
                    ? detail.draftLineBases?.[index]
                    : findPlanOption({
                          options,
                          vertical: line.vertical,
                          planVersionId: line.planVersionId
                      });
            return formLineFromVersion({
                line,
                base: base?.planVersionId === line.planVersionId ? base : null
            });
        }),
        items: version.content.items,
        amount: `${Math.floor(version.amountMinor / 100)}.${String(version.amountMinor % 100).padStart(2, '0')}`,
        cycle: version.cycle,
        paymentMethod: version.paymentMethod,
        validityDays: version.validityDays,
        conditionsText: version.conditionsText,
        conditions: 'keep'
    };
}

/** Serializes fields shared by create and full-replacement update bodies. */
function toDraftFields({ form }: { readonly form: ProposalForm }): CommercialProposalDraftInput {
    const blockers = getProposalFormBlockers({ form });
    if (blockers.length > 0) throw new ProposalFormValidationError(blockers);
    const amountMinor = parseAmountMinor({ amount: form.amount });
    if (amountMinor === null || amountMinor <= 0) throw new ProposalFormValidationError(['amount']);
    return {
        recipientName: form.recipientName,
        recipientEmail: form.recipientEmail,
        recipientCompany: form.recipientCompany || null,
        locale: form.locale,
        lines: form.lines.map((line, lineIndex) => ({
            vertical: line.vertical,
            planVersionId: line.planVersionId as string,
            entitlements: line.entitlements.map(({ key, quota }, index) => ({
                key,
                quota:
                    quota === null
                        ? null
                        : requireProposalNumber({
                              value: quota,
                              path: `lines.${lineIndex}.entitlements.${index}.quota`
                          })
            })),
            limits: line.limits.map(({ key, value }, index) => ({
                key,
                value: requireProposalNumber({
                    value,
                    path: `lines.${lineIndex}.limits.${index}.value`
                })
            })),
            complements: line.complements.map(({ addonVersionId, quantity }, index) => ({
                addonVersionId,
                quantity: requireProposalNumber({
                    value: quantity,
                    path: `lines.${lineIndex}.complements.${index}.quantity`
                })
            }))
        })),
        items: [...form.items],
        amountMinor,
        cycle: form.cycle,
        paymentMethod: form.paymentMethod,
        validityDays: requireProposalNumber({ value: form.validityDays, path: 'validityDays' }),
        conditions: form.conditions
    };
}

/** Serializes a new proposal, including optional account linkage. */
export function toDraftInput({
    form
}: {
    readonly form: ProposalForm;
}): CommercialProposalCreateInput {
    return {
        ...toDraftFields({ form }),
        ...(form.linkedUserId ? { linkedUserId: form.linkedUserId } : {})
    };
}

/** Replaces a draft; linked accounts use their own endpoint, never this body. */
export function toDraftUpdateInput({
    form,
    expectedUpdatedAt
}: {
    readonly form: ProposalForm;
    readonly expectedUpdatedAt: string;
}): CommercialProposalDraftUpdateInput {
    return { ...toDraftFields({ form }), expectedUpdatedAt };
}
