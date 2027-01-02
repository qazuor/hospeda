import {
    type AdminAgreementDetailResponse,
    AgreementCreateRequestSchema,
    AgreementCustomerSchema,
    AgreementLineInputSchema
} from '@repo/schemas';
import { z } from 'zod';
import { type AgreementWizardDraft, createAgreementWizardDraft } from './agreement-wizard-draft';

/** Untrusted in-memory input is recovered field by field using the offer contract. */
export function parseAgreementPrefill({
    initialDraft
}: {
    readonly initialDraft: unknown;
}): AgreementWizardDraft {
    const empty = createAgreementWizardDraft();
    const fields = AgreementCreateRequestSchema.shape;
    const newCustomer = AgreementCustomerSchema.options[1].shape;
    // A proposal's lines arrive without their private plan, which staff picks in the wizard.
    const proposalId = z.object({ proposalId: fields.proposalId }).safeParse(initialDraft);
    const lines = proposalId.data?.proposalId
        ? z.array(
              AgreementLineInputSchema.extend({
                  planVersionId: AgreementLineInputSchema.shape.planVersionId.or(z.literal(''))
              })
          )
        : fields.lines;
    const parsed = z
        .object({
            proposalId: fields.proposalId.catch(undefined),
            customer: z
                .discriminatedUnion('kind', [
                    AgreementCustomerSchema.options[0],
                    z.object({
                        kind: z.literal('NEW'),
                        email: newCustomer.email.catch(''),
                        name: newCustomer.name.catch(''),
                        customerAsked: z.boolean().catch(false)
                    })
                ])
                .nullable()
                .catch(null),
            tradeName: fields.tradeName.catch(''),
            internalNotes: fields.internalNotes.catch('').transform((value) => value ?? ''),
            items: fields.items.catch([]),
            lines: lines.catch([]),
            paymentMethod: fields.paymentMethod.nullable().catch(null),
            cycle: fields.cycle.or(z.literal('')).catch(''),
            amountMinor: fields.amountMinor.nullable().catch(null),
            graceDays: fields.graceDays.catch(null)
        })
        .safeParse(initialDraft);
    return parsed.success ? parsed.data : empty;
}

/** Copy only editable terms; lifecycle state and customer data never enter a URL. */
export function agreementReplacementDraft({
    detail
}: {
    readonly detail: AdminAgreementDetailResponse;
}): AgreementWizardDraft {
    // The terms in force, else the pending offer, else the last closed version.
    const version =
        detail.versions.find((row) => row.status === 'ACTIVE') ??
        detail.versions.find((row) => row.status === 'OFFERED') ??
        detail.versions[0];
    return parseAgreementPrefill({
        initialDraft: {
            ...version,
            customer: { kind: 'EXISTING', userId: detail.customer.userId },
            tradeName: detail.tradeName,
            internalNotes: detail.internalNotes ?? '',
            lines: version?.lines.map(({ vertical, planVersionId }) => ({
                vertical,
                planVersionId
            }))
        }
    });
}
