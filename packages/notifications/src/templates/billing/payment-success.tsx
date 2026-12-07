import { Section, Text } from '@react-email/components';
import { Button, EMAIL_TINTED_BOX_CLASS, EmailLayout, emailPalette } from '@repo/email';
import type { Major } from '../../types/money.js';
import { Heading } from '../components/heading.js';
import { InfoRow } from '../components/info-row.js';
import { formatMajorCurrency } from '../utils/index.js';

/**
 * Props for PaymentSuccess email template
 */
export interface PaymentSuccessProps {
    recipientName: string;
    /**
     * Amount in MAJOR units (ARS pesos), NOT centavos. Matches
     * `PaymentNotificationPayload.amount`'s only producer,
     * `sendPaymentSuccessNotification`, which types the value {@link Major}
     * for exactly this reason (HOS-713/HOS-720). Formatted with
     * {@link formatMajorCurrency}, never `formatCurrency` — that one divides
     * by 100 (HOS-839).
     */
    amount: Major;
    currency: string;
    planName: string;
    /** Base URL for CTA links (e.g. 'https://hospeda.com.ar') */
    baseUrl: string;
    paymentMethod?: string;
}

/**
 * Payment success email template
 * Sent when a payment is successfully processed
 *
 * @param props - Payment success data
 */
export function PaymentSuccess({
    recipientName,
    amount,
    currency,
    planName,
    baseUrl,
    paymentMethod
}: PaymentSuccessProps) {
    const formattedAmount = formatMajorCurrency({ amount, currency });

    return (
        <EmailLayout previewText="Pago procesado exitosamente">
            <Heading>Pago confirmado</Heading>

            <Text style={styles.greeting}>Hola {recipientName},</Text>

            <Text style={styles.paragraph}>
                Tu pago ha sido procesado exitosamente. Gracias por mantener tu suscripción activa.
            </Text>

            <Section
                className={EMAIL_TINTED_BOX_CLASS}
                style={styles.receiptBox}
            >
                <InfoRow
                    label="Concepto"
                    value={planName}
                />
                <InfoRow
                    label="Monto"
                    value={formattedAmount}
                />
                {paymentMethod && (
                    <InfoRow
                        label="Método de pago"
                        value={paymentMethod}
                    />
                )}
            </Section>

            <Text style={styles.paragraph}>
                Podés ver y descargar tu recibo desde la pestaña «Recibos» de tu suscripción.
            </Text>

            <Button href={`${baseUrl}/es/mi-cuenta/recibos/`}>Ver recibo</Button>

            <Text style={styles.footerNote}>Este correo confirma el pago de tu suscripción.</Text>
        </EmailLayout>
    );
}

const styles = {
    greeting: {
        color: '#1e293b',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '0 0 16px'
    },
    paragraph: {
        color: '#475569',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '0 0 16px'
    },
    receiptBox: {
        backgroundColor: emailPalette.pageBackground,
        border: `1px solid ${emailPalette.border}`,
        borderRadius: '8px',
        padding: '24px',
        margin: '24px 0'
    },
    footerNote: {
        color: '#64748b',
        fontSize: '14px',
        lineHeight: '20px',
        margin: '24px 0 0',
        textAlign: 'center' as const
    }
};
