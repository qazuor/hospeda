/**
 * The broken-calendar email as it was before the units (HOS-4102), copied whole.
 *
 * The email of a common listing must stay equal to it. It uses the shared layout, so a change of
 * the layout alone does not tell them apart. Change it only if that email is meant to change.
 */
import { Text } from '@react-email/components';
import { Button, Callout, EmailLayout } from '@repo/email';
import { Heading } from '../../src/templates/components/heading';
import { InfoRow } from '../../src/templates/components/info-row';

interface CommonListingCalendarEmailProps {
    readonly recipientName: string;
    readonly accommodationName: string;
    readonly providerLabel: string;
    readonly reconnectUrl: string;
}

/** Renders that email. */
export function CommonListingCalendarEmail({
    recipientName,
    accommodationName,
    providerLabel,
    reconnectUrl
}: CommonListingCalendarEmailProps) {
    return (
        <EmailLayout
            previewText={`Tu calendario de ${providerLabel} dejó de sincronizarse — revisá ${accommodationName}`}
        >
            <Heading>Tu calendario de {providerLabel} dejó de sincronizarse</Heading>

            <Text style={styles.greeting}>Hola {recipientName},</Text>

            <Text style={styles.paragraph}>
                Detectamos un problema al sincronizar el calendario externo de{' '}
                <strong>{providerLabel}</strong> conectado a tu alojamiento{' '}
                <strong>{accommodationName}</strong>.
            </Text>

            <Text style={styles.warningBanner}>
                Mientras esto no se resuelva, es posible que en Hospeda se muestren como disponibles
                fechas que ya están reservadas en {providerLabel}, lo que puede generar una{' '}
                <strong>doble reserva</strong>.
            </Text>

            <Callout tone="warning">
                <InfoRow
                    label="Alojamiento"
                    value={accommodationName}
                />
                <InfoRow
                    label="Origen"
                    value={providerLabel}
                />
                <InfoRow
                    label="Estado"
                    value="Sincronización interrumpida"
                />
            </Callout>

            <Text style={styles.paragraph}>
                Para evitar el riesgo de doble reserva, te recomendamos reconectar el calendario
                cuanto antes.
            </Text>

            <Button href={reconnectUrl}>Reconectar calendario</Button>

            <Text style={styles.footer}>
                Si el problema continúa después de reconectar, escribinos a nuestro equipo de
                soporte y te ayudamos a resolverlo.
            </Text>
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
    warningBanner: {
        color: '#b45309',
        fontSize: '16px',
        lineHeight: '24px',
        fontWeight: '600',
        margin: '0 0 16px'
    },
    footer: {
        color: '#94a3b8',
        fontSize: '14px',
        lineHeight: '20px',
        margin: '0 0 16px'
    }
};
