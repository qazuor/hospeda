import {
    ATTEMPT_NOT_COMPLETED_SUBJECT,
    AttemptNotCompleted,
    type AttemptNotCompletedKind
} from '../../templates/billing/index.js';

const isAttemptKind = (value: unknown): value is AttemptNotCompletedKind =>
    typeof value === 'string' && Object.hasOwn(ATTEMPT_NOT_COMPLETED_SUBJECT, value);

/**
 * Renders the `billing.attempt-not-completed` outbox mail (S41, HOS-4525).
 *
 * @param input.data - The already-validated object payload of the outbox row.
 * @param input.subscriptionUrl - Absolute link to Mi Suscripción.
 * @returns The subject and the React body.
 * @throws {TypeError} When a required payload field is missing or malformed.
 */
export function attemptNotCompleted(input: {
    readonly data: Record<string, unknown>;
    readonly subscriptionUrl: string;
}) {
    const { data, subscriptionUrl } = input;
    if (
        typeof data.subscriptionId !== 'string' ||
        typeof data.vertical !== 'string' ||
        !isAttemptKind(data.attempt) ||
        (data.planName !== null && typeof data.planName !== 'string')
    )
        throw new TypeError('Faltan datos requeridos del aviso de intento sin completar');
    return {
        subject: ATTEMPT_NOT_COMPLETED_SUBJECT[data.attempt],
        react: (
            <AttemptNotCompleted
                attempt={data.attempt}
                vertical={data.vertical}
                planName={data.planName}
                actionUrl={subscriptionUrl}
            />
        )
    };
}
