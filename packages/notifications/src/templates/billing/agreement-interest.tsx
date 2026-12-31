import {
    AgreementCustomerResponse,
    type AgreementCustomerResponseProps
} from './agreement-customer-response.js';

/** Informational staff notice that never implies acceptance or a payment. */
export function AgreementInterest(props: AgreementCustomerResponseProps) {
    return <AgreementCustomerResponse {...props} />;
}
