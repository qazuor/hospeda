import {
    type AdminAgreementEligibilityResponse,
    type AgreementCreateRequest,
    AgreementCreateRequestSchema,
    type AgreementCustomer,
    type AgreementLineInput,
    type AgreementVersionTerms,
    AgreementVersionTermsSchema
} from '@repo/schemas';

/** In-memory, incomplete terms; never persisted before an offer. */
export interface AgreementWizardDraft {
    customer:
        | AgreementCustomer
        | (Omit<Extract<AgreementCustomer, { kind: 'NEW' }>, 'customerAsked'> & {
              customerAsked: boolean;
          })
        | null;
    tradeName: string;
    internalNotes: string;
    items: string[];
    lines: AgreementLineInput[];
    paymentMethod: 'CARD' | 'MANUAL' | null;
    cycle: 'monthly' | 'annual' | '';
    amountMinor: number | null;
    graceDays: number | null;
    /** The accepted proposal this offer converts (HOS-3250). */
    proposalId?: string;
}

/** A trade name is public copy, never an account's personal display name. */
export function createAgreementWizardDraft(): AgreementWizardDraft {
    return {
        customer: null,
        tradeName: '',
        internalNotes: '',
        items: [],
        lines: [],
        paymentMethod: null,
        cycle: 'monthly',
        amountMinor: null,
        graceDays: null
    };
}

/** The terms of a request, without the customer data a new version never carries. */
export function versionTerms(request: AgreementCreateRequest): AgreementVersionTerms {
    const { paymentMethod, cycle, amountMinor, graceDays, lines, items } = request;
    return AgreementVersionTermsSchema.parse({
        paymentMethod,
        cycle,
        amountMinor,
        graceDays,
        lines,
        items
    });
}

/** Validate the draft at the request boundary without creating an account. */
export function agreementDraftToRequest({
    draft
}: {
    readonly draft: AgreementWizardDraft;
}): AgreementCreateRequest | null {
    const parsed = AgreementCreateRequestSchema.safeParse({
        ...draft,
        graceDays: draft.paymentMethod === 'MANUAL' ? null : draft.graceDays
    });
    return parsed.success ? parsed.data : null;
}

/**
 * What the customer's current agreement does to a new offer, as the server decides it: a pending
 * offer or a live agreement refuses any, one whose end is scheduled refuses only a manual one.
 */
export function currentAgreementEffect({
    eligibility
}: {
    readonly eligibility: AdminAgreementEligibilityResponse | null | undefined;
}): 'AGREEMENT_ALREADY_OFFERED' | 'AGREEMENT_ALREADY_LIVE' | 'ENDING' | null {
    const current = eligibility?.currentAgreement;
    if (!current) return null;
    if (current.status === 'OFFERED') return 'AGREEMENT_ALREADY_OFFERED';
    return current.payerStatus === 'CANCEL_SCHEDULED' ? 'ENDING' : 'AGREEMENT_ALREADY_LIVE';
}
