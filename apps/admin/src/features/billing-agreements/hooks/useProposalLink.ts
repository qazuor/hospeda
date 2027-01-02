import { useState } from 'react';
import type { AgreementWizardDraft } from '../lib/agreement-wizard-draft';

/** Who a draft is for: the account, or the email of the one to be created. */
export const customerIdentity = (customer: AgreementWizardDraft['customer']) =>
    customer?.kind === 'EXISTING' ? customer.userId : customer?.email || null;

const samePerson = (customer: AgreementWizardDraft['customer']) =>
    customerIdentity(customer)?.toLowerCase() ?? null;

/**
 * Keeps a conversion tied to the person of its proposal (HOS-3330). Picking somebody else by hand
 * ends the conversion; having no customer for a moment, or correcting their data, does not.
 *
 * @param input - The customer the wizard opened with
 */
export function useProposalLink({
    customer
}: {
    readonly customer: AgreementWizardDraft['customer'];
}) {
    const [owner, setOwner] = useState(() => samePerson(customer));
    const [detached, setDetached] = useState(false);
    return {
        /** Whether this wizard stopped being the conversion of its proposal. */
        detached,
        /** The server says the proposal's person already has this account. */
        adopt: ({ userId }: { readonly userId: string }) => setOwner(userId.toLowerCase()),
        /** What a customer chosen by hand changes in the draft. */
        follow: ({
            draft,
            next
        }: {
            readonly draft: AgreementWizardDraft;
            readonly next: AgreementWizardDraft['customer'];
        }): Partial<AgreementWizardDraft> => {
            const person = samePerson(next);
            if (!draft.proposalId || person === null || person === owner) return {};
            setDetached(true);
            return { proposalId: undefined };
        }
    };
}
