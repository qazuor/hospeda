import type { AuthorizeAgreementPorts } from '@repo/service-core';
import { getClock } from '../../utils/clock';
import { env } from '../../utils/env';
import { getPaymentProvider } from '../../utils/payment-provider';
import { beforeCancelNotice } from '../billing-subscription/before-cancel-notice';

/**
 * The ports of an agreement authorization, the same for My account and for the signed link:
 * the provider, the injected clock, the notice sent before any cancellation and the web origin.
 */
export function buildAuthorizeAgreementPorts(): AuthorizeAgreementPorts {
    return {
        provider: getPaymentProvider(),
        clock: getClock().clock,
        beforeCancelNotice,
        siteUrl: env.HOSPEDA_SITE_URL
    };
}
