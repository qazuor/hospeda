import { Text } from '@react-email/components';
import { Button, Callout, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import { InfoRow } from '../components/info-row.js';

/** Props of the AI chat quota threshold mail (HOS-2674 D-4b). */
export interface AiChatQuotaThresholdEmailProps {
    /** Lowercase noun of the listing vertical, e.g. «alojamiento». */
    readonly verticalName: string;
    /** 80: nearly used up. 100: used up. */
    readonly threshold: 80 | 100;
    /** Counted calls in the calendar month. */
    readonly used: number;
    /** The owner's monthly limit. */
    readonly limit: number;
    /** Market (Argentina) date the quota renews, already formatted. */
    readonly resetDate: string;
    /** Absolute URL of the owner plans page of the vertical, built by the renderer. */
    readonly plansUrl: string;
}

/**
 * Mail sent when an owner's AI chat quota reaches 80% or 100% of its calendar
 * month. At 100% it says tourists can still write through Consultar.
 *
 * @param props - See {@link AiChatQuotaThresholdEmailProps}
 */
export function AiChatQuotaThresholdEmail({
    verticalName,
    threshold,
    used,
    limit,
    resetDate,
    plansUrl
}: AiChatQuotaThresholdEmailProps) {
    const exhausted = threshold === 100;
    return (
        <EmailLayout
            previewText={
                exhausted
                    ? `Tu ${verticalName} agotó sus consultas de IA de este mes`
                    : `Tu ${verticalName} ya usó el 80% de sus consultas de IA de este mes`
            }
        >
            <Heading>
                {exhausted
                    ? `Tu ${verticalName} agotó sus consultas de IA`
                    : `Tu ${verticalName} está por agotar sus consultas de IA`}
            </Heading>
            <Text>
                Este mes calendario los turistas hicieron {used} de {limit} consultas de IA en tu{' '}
                {verticalName}. El cupo se cuenta por mes calendario y se renueva el {resetDate}{' '}
                (hora de Argentina).
            </Text>
            <Callout tone={exhausted ? 'warning' : 'info'}>
                <InfoRow
                    label="Consultas de IA de tus turistas"
                    value={`${used} de ${limit}`}
                />
                <InfoRow
                    label="Se renueva el"
                    value={resetDate}
                />
            </Callout>
            {exhausted ? (
                <Text>
                    Hasta que se renueve, los viajeros no pueden usar el chat con IA en tu{' '}
                    {verticalName}, pero siguen pudiendo escribirte desde el botón Consultar.
                </Text>
            ) : (
                <Text>
                    Cuando llegues al límite, los viajeros dejan de ver el chat con IA y pasan a
                    escribirte desde el botón Consultar. Si querés que sigan recibiendo respuestas
                    automáticas, podés mejorar tu plan.
                </Text>
            )}
            <Button href={plansUrl}>Ver planes</Button>
        </EmailLayout>
    );
}
