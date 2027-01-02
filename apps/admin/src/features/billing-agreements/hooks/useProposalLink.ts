import { useRef, useState } from 'react';
import type { AgreementWizardDraft } from '../lib/agreement-wizard-draft';

/** Who a draft is for: the account, or the email of the one to be created. */
export const customerIdentity = (customer: AgreementWizardDraft['customer']) =>
    customer?.kind === 'EXISTING' ? customer.userId : customer?.email || null;

const samePerson = (customer: AgreementWizardDraft['customer']) =>
    customerIdentity(customer)?.toLowerCase() ?? null;

/** The conversion as staff left it, to give back if its person is chosen again. */
interface LeftConversion {
    readonly draft: AgreementWizardDraft;
    readonly customerName: string;
}

/** What a customer chosen by hand does to a conversion. */
export interface ProposalFollowUp {
    /** Merged into the draft together with the chosen customer. */
    readonly link: Partial<AgreementWizardDraft>;
    /** Set when the proposal's person is back: their terms replace the draft's. */
    readonly restore?: {
        readonly customerName: string;
        readonly apply: (current: AgreementWizardDraft) => Partial<AgreementWizardDraft>;
    };
}

/**
 * Keeps a conversion tied to the person of its proposal (HOS-3330). Another person, or another
 * email for the account to create, ends the conversion; having no customer for a moment does not.
 * Choosing the proposal's person again gives back the terms as they were left, the link included.
 * The trade name and the notes staff has typed since then win over the ones left behind.
 *
 * @param input - The draft the wizard opened with
 */
export function useProposalLink({ initial }: { readonly initial: AgreementWizardDraft }) {
    const [proposalId] = useState(() => initial.proposalId);
    // Refs: one choice reports twice, the second time from a render that has not seen the first.
    const owner = useRef(samePerson(initial.customer));
    const left = useRef<LeftConversion | null>(null);
    const [detached, setDetached] = useState(false);
    return {
        /** Whether this wizard stopped being the conversion of its proposal. */
        detached,
        /** The server says the proposal's person already has this account. */
        adopt: ({
            draft,
            userId
        }: {
            readonly draft: AgreementWizardDraft;
            readonly userId: string;
        }) => {
            if (draft.proposalId) owner.current = userId.toLowerCase();
        },
        /** What a customer chosen by hand changes in the draft. */
        follow: ({
            draft,
            patch,
            customerName
        }: {
            readonly draft: AgreementWizardDraft;
            readonly patch: Partial<AgreementWizardDraft>;
            readonly customerName: string;
        }): ProposalFollowUp => {
            if (!proposalId || patch.customer === undefined) return { link: {} };
            const person = samePerson(patch.customer);
            const kept = left.current;
            if (kept && person === owner.current) {
                left.current = null;
                setDetached(false);
                return {
                    link: {},
                    restore: {
                        customerName: kept.customerName,
                        apply: (current) => ({
                            ...kept.draft,
                            ...patch,
                            proposalId,
                            tradeName: patch.tradeName || current.tradeName || kept.draft.tradeName,
                            internalNotes:
                                patch.internalNotes ||
                                current.internalNotes ||
                                kept.draft.internalNotes
                        })
                    }
                };
            }
            if (person === owner.current) return { link: {} };
            if (!kept && samePerson(draft.customer) === owner.current) {
                left.current = { draft, customerName };
            }
            if (person === null) return { link: {} };
            setDetached(true);
            return { link: { proposalId: undefined } };
        }
    };
}
