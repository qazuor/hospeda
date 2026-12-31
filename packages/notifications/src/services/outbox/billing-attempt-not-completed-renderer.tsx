import { AgreementNotice } from '../../templates/billing/agreement-notice.js';
import {
    ATTEMPT_NOT_COMPLETED_SUBJECT,
    AttemptNotCompleted,
    type AttemptNotCompletedKind
} from '../../templates/billing/index.js';
import {
    agreementNoticeAccountCopy,
    agreementNoticeLines,
    agreementNoticeLocaleOf,
    agreementNoticeSubjectOf,
    agreementNoticeText
} from './agreement-notice-copy.js';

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
    if (data.attempt === 'AGREEMENT') {
        if (typeof data.subscriptionId !== 'string') throw new TypeError('Missing agreement payer');
        const locale = agreementNoticeLocaleOf(data.locale);
        const agreement = agreementNoticeSubjectOf(data);
        const text = (key: string) =>
            agreementNoticeText({
                locale,
                key: `agreementAttemptNotCompleted.${key}`,
                values: { tradeName: agreement.agreement.tradeName }
            });
        const subject = text('subject');
        const url = new URL(subscriptionUrl);
        url.pathname = `/${locale}/mi-cuenta/suscripcion/`;
        return {
            subject,
            react: (
                <AgreementNotice
                    locale={locale}
                    subject={subject}
                    heading={subject}
                    paragraphs={[text('body')]}
                    lines={agreementNoticeLines({ locale, subject: agreement })}
                    accountUnclaimed={agreement.accountUnclaimed}
                    accountUrl={url.toString()}
                    {...agreementNoticeAccountCopy(locale)}
                    accountCta={text('action')}
                />
            )
        };
    }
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
