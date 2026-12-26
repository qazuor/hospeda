import { getLocalDateString } from '@repo/utils';
import {
    AgreementArrearsSuspension,
    AgreementDirectCancellation,
    AgreementGraceStarted,
    AgreementPaidAfterCancellation,
    AgreementSignupBeforeCancel,
    AgreementSignupIncomplete,
    AttemptCancelledCancel,
    AttemptReplacedCancel,
    DIRECT_CANCELLATION_SUBJECT,
    DirectCancellation,
    FIRST_CHARGE_DECLINED_CANCEL_SUBJECT,
    FirstChargeDeclinedCancel,
    REVOCATION_CANCEL_SUBJECT,
    RevocationCancel,
    SignupBeforeCancel,
    SignupIncomplete
} from '../../templates/billing/index.js';
import {
    agreementNoticeAccountCopy,
    agreementNoticeDate,
    agreementNoticeLines,
    agreementNoticeLocaleOf,
    agreementNoticeSubjectOf,
    agreementNoticeText,
    agreementSuspensionLines
} from './agreement-notice-copy.js';

type AgreementBeforeCancelKind =
    | 'authorizationExpired'
    | 'attemptCancelled'
    | 'attemptReplaced'
    | 'firstChargeDeclined'
    | 'revocation';

/** Renders one member of the shared pre-activation cancellation family. */
export function renderAgreementBeforeCancel(
    data: Record<string, unknown>,
    kind: AgreementBeforeCancelKind
) {
    const subjectData = agreementNoticeSubjectOf(data);
    const locale = agreementNoticeLocaleOf(data.locale);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación');
    const values = { tradeName: subjectData.agreement.tradeName };
    const key = `signupBeforeCancel.agreement.${kind}`;
    const subject = agreementNoticeText({ locale, key: `${key}.subject`, values });
    return {
        subject,
        react: (
            <AgreementSignupBeforeCancel
                locale={locale}
                subject={subject}
                heading={agreementNoticeText({ locale, key: `${key}.heading`, values })}
                paragraphs={[agreementNoticeText({ locale, key: `${key}.body`, values })]}
                lines={agreementNoticeLines({ locale, subject: subjectData })}
                accountUnclaimed={subjectData.accountUnclaimed}
                showAccountAction={kind === 'revocation'}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
}

/** Renders a legacy or agreement member of the pre-cancellation family. */
export function renderBeforeCancel(data: Record<string, unknown>, kind: AgreementBeforeCancelKind) {
    if ('agreement' in data) return renderAgreementBeforeCancel(data, kind);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación');
    switch (kind) {
        case 'authorizationExpired':
            return { subject: 'Tu autorización pendiente venció', react: <SignupBeforeCancel /> };
        case 'attemptCancelled':
            return {
                subject: 'Cancelamos tu intento pendiente',
                react: <AttemptCancelledCancel />
            };
        case 'attemptReplaced':
            return {
                subject: 'Reemplazamos tu intento anterior',
                react: <AttemptReplacedCancel />
            };
        case 'firstChargeDeclined':
            return {
                subject: FIRST_CHARGE_DECLINED_CANCEL_SUBJECT,
                react: <FirstChargeDeclinedCancel />
            };
        case 'revocation':
            return { subject: REVOCATION_CANCEL_SUBJECT, react: <RevocationCancel /> };
    }
}

/** Renders a direct agreement cancellation. */
export function renderAgreementDirectCancellation(data: Record<string, unknown>) {
    const subjectData = agreementNoticeSubjectOf(data);
    const locale = agreementNoticeLocaleOf(data.locale);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de baja directa');
    const values = { tradeName: subjectData.agreement.tradeName };
    const subject = agreementNoticeText({
        locale,
        key: 'directCancellation.agreement.subject',
        values
    });
    return {
        subject,
        react: (
            <AgreementDirectCancellation
                locale={locale}
                subject={subject}
                heading={agreementNoticeText({
                    locale,
                    key: 'directCancellation.agreement.heading'
                })}
                paragraphs={[
                    agreementNoticeText({
                        locale,
                        key: 'directCancellation.agreement.body',
                        values
                    })
                ]}
                lines={agreementNoticeLines({ locale, subject: subjectData })}
                accountUnclaimed={subjectData.accountUnclaimed}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
}

/** Renders a legacy or agreement direct cancellation. */
export function renderDirectCancellation(data: Record<string, unknown>) {
    if ('agreement' in data) return renderAgreementDirectCancellation(data);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de baja directa');
    return { subject: DIRECT_CANCELLATION_SUBJECT, react: <DirectCancellation /> };
}

/** Renders an agreement signup that did not complete. */
export function renderAgreementSignupIncomplete(data: Record<string, unknown>) {
    const subjectData = agreementNoticeSubjectOf(data);
    const locale = agreementNoticeLocaleOf(data.locale);
    if (
        typeof data.subscriptionId !== 'string' ||
        typeof data.paymentMethod !== 'string' ||
        (data.windowEndsAt !== null && typeof data.windowEndsAt !== 'string')
    )
        throw new TypeError('Faltan datos requeridos del aviso de alta incompleta');
    const values = { tradeName: subjectData.agreement.tradeName };
    const subject = agreementNoticeText({
        locale,
        key: 'signupIncomplete.agreement.subject',
        values
    });
    return {
        subject,
        react: (
            <AgreementSignupIncomplete
                locale={locale}
                subject={subject}
                heading={agreementNoticeText({ locale, key: 'signupIncomplete.agreement.heading' })}
                paragraphs={[
                    agreementNoticeText({
                        locale,
                        key: 'signupIncomplete.agreement.body',
                        values
                    })
                ]}
                lines={agreementNoticeLines({ locale, subject: subjectData })}
                accountUnclaimed={subjectData.accountUnclaimed}
                showAccountAction={false}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
}

/** Renders a legacy or agreement incomplete signup. */
export function renderSignupIncomplete(data: Record<string, unknown>, subscriptionUrl: string) {
    if ('agreement' in data) return renderAgreementSignupIncomplete(data);
    if (
        typeof data.subscriptionId !== 'string' ||
        typeof data.vertical !== 'string' ||
        typeof data.paymentMethod !== 'string' ||
        (data.windowEndsAt !== null && typeof data.windowEndsAt !== 'string') ||
        (data.closedCourtesyMonths !== null && typeof data.closedCourtesyMonths !== 'number')
    )
        throw new TypeError('Faltan datos requeridos del aviso de alta incompleta');
    return {
        subject: 'Tu alta quedó sin completarse',
        react: (
            <SignupIncomplete
                vertical={data.vertical}
                closedCourtesyMonths={data.closedCourtesyMonths}
                actionUrl={subscriptionUrl}
            />
        )
    };
}

/** Renders an agreement suspension for arrears. */
export function renderAgreementArrearsSuspension(
    data: Record<string, unknown>,
    subscriptionUrl: string
) {
    const subjectData = agreementNoticeSubjectOf(data);
    const locale = agreementNoticeLocaleOf(data.locale);
    if (
        typeof data.subscriptionId !== 'string' ||
        (data.paymentMethod !== 'CARD' && data.paymentMethod !== 'MANUAL')
    )
        throw new TypeError('Faltan datos requeridos del aviso de suspensión');
    const values = { tradeName: subjectData.agreement.tradeName };
    const subject = agreementNoticeText({
        locale,
        key: 'arrearsSuspension.agreement.subject',
        values
    });
    return {
        subject,
        react: (
            <AgreementArrearsSuspension
                locale={locale}
                subject={subject}
                heading={agreementNoticeText({
                    locale,
                    key: 'arrearsSuspension.agreement.heading'
                })}
                paragraphs={[
                    agreementNoticeText({
                        locale,
                        key: `arrearsSuspension.agreement.${data.paymentMethod === 'CARD' ? 'card' : 'manual'}`,
                        values
                    })
                ]}
                lines={agreementSuspensionLines({ locale, value: data.agreement })}
                accountUnclaimed={subjectData.accountUnclaimed}
                accountUrl={subscriptionUrl.replace('/es/', `/${locale}/`)}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
}

/** Renders the first failed charge of an active agreement. */
export function renderAgreementGraceStarted(
    data: Record<string, unknown>,
    graceEndsAt: Date,
    subscriptionUrl: string
) {
    const subjectData = agreementNoticeSubjectOf(data);
    const locale = agreementNoticeLocaleOf(data.locale);
    if (typeof data.subscriptionId !== 'string' || Number.isNaN(graceEndsAt.getTime()))
        throw new TypeError('Faltan datos requeridos del aviso de inicio del grace');
    const values = {
        tradeName: subjectData.agreement.tradeName,
        date: agreementNoticeDate({ locale, value: getLocalDateString({ instant: graceEndsAt }) })
    };
    const subject = agreementNoticeText({
        locale,
        key: 'graceStarted.agreement.subject',
        values
    });
    return {
        subject,
        react: (
            <AgreementGraceStarted
                locale={locale}
                subject={subject}
                heading={agreementNoticeText({ locale, key: 'graceStarted.agreement.heading' })}
                paragraphs={[
                    agreementNoticeText({ locale, key: 'graceStarted.agreement.body', values })
                ]}
                lines={agreementNoticeLines({ locale, subject: subjectData })}
                accountUnclaimed={subjectData.accountUnclaimed}
                accountUrl={subscriptionUrl.replace('/es/', `/${locale}/`)}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
}

/** Renders a payment received after an agreement cancellation. */
export function renderAgreementPaidAfterCancellation(
    data: Record<string, unknown>,
    instant: Date,
    subscriptionUrl: string
) {
    const subjectData = agreementNoticeSubjectOf(data);
    const locale = agreementNoticeLocaleOf(data.locale);
    if (
        typeof data.subscriptionId !== 'string' ||
        Number.isNaN(instant.getTime()) ||
        typeof data.recurringAddonsCut !== 'boolean'
    )
        throw new TypeError('Faltan datos requeridos del aviso de pago tras la cancelación');
    const values = {
        tradeName: subjectData.agreement.tradeName,
        date: agreementNoticeDate({ locale, value: getLocalDateString({ instant }) })
    };
    const subject = agreementNoticeText({
        locale,
        key: 'paidAfterCancellation.agreement.subject',
        values
    });
    return {
        subject,
        react: (
            <AgreementPaidAfterCancellation
                locale={locale}
                subject={subject}
                heading={agreementNoticeText({
                    locale,
                    key: 'paidAfterCancellation.agreement.heading'
                })}
                paragraphs={[
                    agreementNoticeText({
                        locale,
                        key: 'paidAfterCancellation.agreement.body',
                        values
                    })
                ]}
                lines={agreementNoticeLines({ locale, subject: subjectData })}
                accountUnclaimed={subjectData.accountUnclaimed}
                accountUrl={subscriptionUrl.replace('/es/', `/${locale}/`)}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
}
