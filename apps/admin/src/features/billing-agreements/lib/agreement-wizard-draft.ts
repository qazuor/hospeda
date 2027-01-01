import {
    type AgreementCreateRequest,
    AgreementCreateRequestSchema,
    type AgreementCustomer,
    type AgreementLineInput
} from '@repo/schemas';

/** In-memory, incomplete terms; never persisted before an offer. */
export interface AgreementWizardDraft {
    customer: AgreementCustomer | null;
    tradeName: string;
    internalNotes: string;
    items: string[];
    lines: AgreementLineInput[];
    paymentMethod: 'CARD' | 'MANUAL' | null;
    cycle: 'monthly' | 'annual';
    amountMinor: number | null;
    graceDays: number | null;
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
