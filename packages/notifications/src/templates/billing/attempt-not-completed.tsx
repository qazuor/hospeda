import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { formatTrialVerticals } from '../../utils/product-domain-copy.js';
import { Heading } from '../components/heading.js';

/** What the person was trying to do when Mercado Pago cancelled the attempt. */
export type AttemptNotCompletedKind = 'SIGNUP' | 'PLAN_CHANGE' | 'PLAN_CHANGE_SUSPENDED';

/** Props of {@link AttemptNotCompleted}. */
export interface AttemptNotCompletedProps {
    readonly attempt: AttemptNotCompletedKind;
    readonly vertical: string;
    /** Display name of the plan being paid, or null when the row has none. */
    readonly planName: string | null;
    /** Absolute URL of Mi Suscripción, built by the renderer from the site URL. */
    readonly actionUrl: string;
}

/** Subject and heading of each kind of attempt. */
export const ATTEMPT_NOT_COMPLETED_SUBJECT: Record<AttemptNotCompletedKind, string> = {
    SIGNUP: 'No se pudo completar tu alta',
    PLAN_CHANGE: 'No se pudo completar tu cambio de plan',
    PLAN_CHANGE_SUSPENDED: 'No se pudo completar tu cambio de plan'
};

const WHAT_STAYS: Record<AttemptNotCompletedKind, string | null> = {
    SIGNUP: null,
    PLAN_CHANGE: 'Tu plan actual sigue igual.',
    PLAN_CHANGE_SUSPENDED: 'Tu suscripción anterior sigue suspendida.'
};

/** Tells the person Mercado Pago could not complete their signup or plan change (S41). */
export function AttemptNotCompleted({
    attempt,
    vertical,
    planName,
    actionUrl
}: AttemptNotCompletedProps) {
    const subject = ATTEMPT_NOT_COMPLETED_SUBJECT[attempt];
    const what = attempt === 'SIGNUP' ? 'tu alta' : 'tu cambio';
    const verticalName = formatTrialVerticals({ verticals: [vertical] });
    const whatStays = WHAT_STAYS[attempt];
    return (
        <EmailLayout previewText={subject}>
            <Heading>{subject}</Heading>
            <Text>
                {planName === null
                    ? `Mercado Pago no pudo completar el pago de ${what} en ${verticalName}.`
                    : `Mercado Pago no pudo completar el pago de ${what} al plan ${planName} en ${verticalName}.`}{' '}
                No se te cobró nada.
            </Text>
            {whatStays === null ? null : <Text>{whatStays}</Text>}
            <Text>Podés intentarlo de nuevo con otra tarjeta desde Mi suscripción.</Text>
            <Button href={actionUrl}>Intentar de nuevo</Button>
        </EmailLayout>
    );
}
