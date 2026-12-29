import { Link, Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Subject of P1's credited-payment receipt notice (HOS-1675). */
export const PAYMENT_CREDITED_SUBJECT = 'Recibimos tu pago';

/** The referral program's values the receipt's call to action needs (HOS-3101). */
export interface PaymentCreditedReferralCta {
    /** Site origin the link is built on (no trailing slash). */
    readonly baseUrl: string;
    /** Months a referral earns, read from `referral_program` by the caller (G7). */
    readonly rewardMonths: number;
}

/** «un mes» for one month, «N meses» otherwise. */
function formatRewardMonths(months: number): string {
    return months === 1 ? 'un mes' : `${months} meses`;
}

/** P1 transition: the credited-payment receipt email (HOS-1675). */
export function PaymentCredited({
    amount,
    receiptNumber,
    creditedDate,
    planName,
    receiptUrl,
    referralCta,
    accountUnclaimed = false
}: {
    readonly amount: string;
    /** User-facing plan the payment belongs to (HOS-1993); absent for add-ons and legacy rows. */
    readonly planName?: string | null;
    readonly receiptNumber: number;
    readonly creditedDate: string;
    /** Page that opens the receipt, with its token (HOS-2765); the button is omitted without it. */
    readonly receiptUrl?: string | null;
    /** One line inviting the payer to the referral program (HOS-3101); omitted when the program is off. */
    readonly referralCta?: PaymentCreditedReferralCta | null;
    /** The customer never activated the account: the footer offers no way into it (AC-18.10). */
    readonly accountUnclaimed?: boolean;
}) {
    return (
        <EmailLayout
            previewText={PAYMENT_CREDITED_SUBJECT}
            footerLink={accountUnclaimed ? 'none' : 'preferences'}
        >
            <Heading>{PAYMENT_CREDITED_SUBJECT}</Heading>
            <Text>
                Acreditamos tu pago de {amount}
                {planName ? ` por tu suscripción a ${planName}` : ''}.
            </Text>
            <Text>
                Comprobante n.º {receiptNumber}, del {creditedDate}.
            </Text>
            <Text>
                Es un comprobante no fiscal: no es una factura. Guardá este correo como constancia
                de tu pago.
            </Text>
            {receiptUrl ? <Button href={receiptUrl}>Ver recibo</Button> : null}
            {referralCta ? (
                <Text>
                    <Link href={`${referralCta.baseUrl}/es/mi-cuenta/referidos/`}>
                        {`Invitá a un colega y ganá ${formatRewardMonths(referralCta.rewardMonths)} gratis`}
                    </Link>
                </Text>
            ) : null}
        </EmailLayout>
    );
}
