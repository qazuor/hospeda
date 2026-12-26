import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { formatTrialVerticals } from '../../utils/product-domain-copy.js';
import { Heading } from '../components/heading.js';
import { formatDate } from '../utils/index.js';

export { AgreementNotice as AgreementGraceReminder } from './agreement-notice.js';

export const GRACE_REMINDER_SUBJECT = 'Tu suscripción sigue en período de gracia';

/** Reminder sent while a subscription remains in its grace period. */
export function GraceReminder({
    vertical,
    graceEndDate,
    daysBefore,
    subscriptionUrl,
    paymentMethod,
    planChangePending,
    scheduledChange
}: {
    readonly vertical: string;
    readonly graceEndDate: string;
    readonly daysBefore: number;
    readonly subscriptionUrl: string;
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly planChangePending?: boolean;
    readonly scheduledChange?: { readonly planName: string; readonly effectiveDate: string };
}) {
    const verticalName = formatTrialVerticals({ verticals: [vertical] });
    const remaining = daysBefore === 1 ? 'Falta 1 día' : `Faltan ${daysBefore} días`;
    return (
        <EmailLayout previewText={GRACE_REMINDER_SUBJECT}>
            <Heading>{GRACE_REMINDER_SUBJECT}</Heading>
            <Text>
                Tu suscripción de {verticalName} sigue en período de gracia. {remaining} para el{' '}
                {formatDate({ dateString: graceEndDate })}, cuando termina este período.
            </Text>
            {paymentMethod === 'CARD' ? (
                <Text>
                    Si cambiás la tarjeta en Mercado Pago, el cobro se reintenta en el momento. No
                    podemos garantizar que se apruebe.
                </Text>
            ) : (
                <Text>
                    Si realizás la transferencia antes de esa fecha, evitás la suspensión de tu
                    suscripción.
                </Text>
            )}
            <Text>
                Si el cobro no entra antes de esa fecha, tu suscripción se suspende y vas a tener
                que volver a suscribirte.
            </Text>
            {scheduledChange ? (
                <Text>
                    Tu cambio al plan {scheduledChange.planName}, programado para el{' '}
                    {scheduledChange.effectiveDate}, sigue en pie.
                </Text>
            ) : null}
            {planChangePending ? <Text>Tu cambio de plan sigue pendiente.</Text> : null}
            <Button href={subscriptionUrl}>Ir a Mi Suscripción</Button>
        </EmailLayout>
    );
}
