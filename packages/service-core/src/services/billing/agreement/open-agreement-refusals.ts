/**
 * What another agreement of the customer refuses (AC-1.4, D14, D34), in one place so the offer and
 * its preview name the same reason in the same order.
 *
 * @module services/billing/agreement/open-agreement-refusals
 */

import type { AgreementVersionTerms } from '@repo/schemas';
import type { CustomerOpenAgreement } from './read-customer-open-agreements.ts';

/** One refusal another agreement causes. */
export type OpenAgreementRefusal =
    | {
          readonly code: 'AGREEMENT_ALREADY_OFFERED' | 'AGREEMENT_ALREADY_LIVE';
          readonly params: { readonly existingAgreementId: string };
      }
    | {
          readonly code: 'AGREEMENT_PREVIOUS_NOT_ENDED';
          readonly params: { readonly previousAgreementId: string };
      };

/**
 * Every refusal the customer's open agreements cause: first an `OFFERED` one, then an `ACTIVE`
 * one that is not ending, then an `ACTIVE` one whose payer is `CANCEL_SCHEDULED`. The last one
 * refuses a MANUAL offer only (D34): a CARD offer is authorized once the old one is over (D14).
 *
 * @param input.open - The customer's `OFFERED` and `ACTIVE` agreements
 * @param input.paymentMethod - Of the terms being offered
 * @returns The refusals, the one the offer answers first
 */
export function openAgreementRefusals(input: {
    readonly open: readonly CustomerOpenAgreement[];
    readonly paymentMethod: AgreementVersionTerms['paymentMethod'];
}): readonly OpenAgreementRefusal[] {
    const { open, paymentMethod } = input;
    const active = open.filter(({ status }) => status === 'ACTIVE');
    const ending = active.filter(({ payerStatus }) => payerStatus === 'CANCEL_SCHEDULED');
    return [
        ...open
            .filter(({ status }) => status === 'OFFERED')
            .map(({ agreementId }) => ({
                code: 'AGREEMENT_ALREADY_OFFERED' as const,
                params: { existingAgreementId: agreementId }
            })),
        ...active
            .filter(({ payerStatus }) => payerStatus !== 'CANCEL_SCHEDULED')
            .map(({ agreementId }) => ({
                code: 'AGREEMENT_ALREADY_LIVE' as const,
                params: { existingAgreementId: agreementId }
            })),
        ...(paymentMethod === 'MANUAL' ? ending : []).map(({ agreementId }) => ({
            code: 'AGREEMENT_PREVIOUS_NOT_ENDED' as const,
            params: { previousAgreementId: agreementId }
        }))
    ];
}
