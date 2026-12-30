import { createT, type SupportedLocale } from '@/lib/i18n';

/** Non-purchasable pricing situation shared by all plan readers. */
export function AgreementPricingNotice({
    agreementState,
    paymentMethod,
    locale
}: {
    readonly agreementState: 'INCLUDED' | 'PENDING_AUTHORIZATION';
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly locale: SupportedLocale;
}) {
    const t = createT(locale);
    const key =
        agreementState === 'INCLUDED'
            ? 'included'
            : paymentMethod === 'MANUAL'
              ? 'pendingManual'
              : 'pending';
    return <p data-agreement-pricing>{t(`billing.agreements.pricingSituation.${key}`)}</p>;
}
