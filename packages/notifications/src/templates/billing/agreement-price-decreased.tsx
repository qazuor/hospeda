import { AgreementNotice, type AgreementNoticeProps } from './agreement-notice.js';

/** Props of the notice that the price of an agreement went down (AC-8.1). */
export type AgreementPriceDecreasedProps = Omit<
    AgreementNoticeProps,
    'children' | 'showAccountAction'
> & { readonly accountUrl: string };

/**
 * Tells the customer of an agreement its old and new price and from which charge the new one
 * applies. The lines do not change with a decrease: they only say which agreement it is.
 */
export function AgreementPriceDecreased(props: AgreementPriceDecreasedProps) {
    return <AgreementNotice {...props} />;
}
