/**
 * Composition root of the agreement offer (HOS-3349): what `createAgreementOffer` needs from this
 * app. The staff route that calls it (phase 6) takes its ports from here.
 *
 * @module services/agreement-offer/agreement-offer-ports
 */

import { type AgreementOfferPorts, beginProposalConversion } from '@repo/service-core';
import { beforeCancelNotice } from '../../routes/billing-subscription/before-cancel-notice';
import { getClock } from '../../utils/clock';
import { getPaymentProvider } from '../../utils/payment-provider';
import { createAgreementCustomerAccount } from './create-customer-account';

/** Builds the ports of one offer. */
export function buildAgreementOfferPorts(): AgreementOfferPorts {
    return {
        provider: getPaymentProvider(),
        clock: getClock().clock,
        beforeCancelNotice,
        beginProposalConversion,
        createCustomerAccount: createAgreementCustomerAccount
    };
}
