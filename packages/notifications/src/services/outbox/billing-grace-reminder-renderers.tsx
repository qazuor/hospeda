import type { EmailOutboxRow } from '@repo/db';
import { getLocalDateString } from '@repo/utils';
import {
    AgreementGraceReminder,
    GRACE_REMINDER_SUBJECT,
    GraceReminder
} from '../../templates/billing/grace-reminder.js';
import {
    agreementNoticeAccountCopy,
    agreementNoticeDate,
    agreementNoticeLines,
    agreementNoticeLocaleOf,
    agreementNoticeSubjectOf,
    agreementNoticeText
} from './agreement-notice-copy.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';
import { parseGraceScheduledChange } from './grace-scheduled-change.js';

function renderGraceReminder(row: EmailOutboxRow, siteUrl: string) {
    const payload: unknown = row.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
        throw new TypeError('Faltan datos requeridos del aviso de período de gracia');
    const data = payload as Record<string, unknown>;
    if ('agreement' in data) {
        const subjectData = agreementNoticeSubjectOf(data);
        const locale = agreementNoticeLocaleOf(data.locale);
        const paymentMethod = data.paymentMethod;
        const endDate = typeof data.graceEndsAt === 'string' ? new Date(data.graceEndsAt) : null;
        if (
            typeof data.subscriptionId !== 'string' ||
            !endDate ||
            !Number.isFinite(endDate.getTime()) ||
            typeof data.daysBefore !== 'number' ||
            !Number.isInteger(data.daysBefore) ||
            data.daysBefore <= 0 ||
            typeof data.deadlinesVersion !== 'number' ||
            !Number.isInteger(data.deadlinesVersion) ||
            data.deadlinesVersion <= 0 ||
            (paymentMethod !== 'CARD' && paymentMethod !== 'MANUAL')
        )
            throw new TypeError('Faltan datos requeridos del aviso de período de gracia');
        // MANUAL names the day the installment is payable until (AC-16.4), sent by the producer;
        // the renderer never computes the 10th. It is required, so the payload is rejected without it.
        if (
            paymentMethod === 'MANUAL' &&
            (typeof data.lastPayableDay !== 'string' ||
                !/^\d{4}-\d{2}-\d{2}$/.test(data.lastPayableDay))
        )
            throw new TypeError('Faltan datos requeridos del aviso de período de gracia');
        const values = {
            tradeName: subjectData.agreement.tradeName,
            date:
                paymentMethod === 'MANUAL'
                    ? agreementNoticeDate({ locale, value: data.lastPayableDay as string })
                    : agreementNoticeDate({
                          locale,
                          value: getLocalDateString({ instant: endDate })
                      }),
            days: data.daysBefore
        };
        const subject = agreementNoticeText({
            locale,
            key: 'graceReminder.agreement.subject',
            values
        });
        const accountCopy = agreementNoticeAccountCopy(locale);
        return {
            subject,
            react: (
                <AgreementGraceReminder
                    locale={locale}
                    subject={subject}
                    heading={agreementNoticeText({
                        locale,
                        key: 'graceReminder.agreement.heading'
                    })}
                    paragraphs={[
                        agreementNoticeText({
                            locale,
                            key:
                                paymentMethod === 'MANUAL'
                                    ? 'graceReminder.agreement.manualBody'
                                    : `graceReminder.agreement.body_${data.daysBefore === 1 ? 'one' : 'other'}`,
                            values
                        }),
                        agreementNoticeText({
                            locale,
                            key: `graceReminder.agreement.${paymentMethod === 'CARD' ? 'card' : 'manual'}`,
                            values
                        })
                    ]}
                    lines={agreementNoticeLines({ locale, subject: subjectData })}
                    accountUnclaimed={subjectData.accountUnclaimed}
                    accountUrl={`${siteUrl.replace(/\/$/, '')}/${locale}/mi-cuenta/suscripcion/`}
                    {...accountCopy}
                />
            )
        };
    }
    // Only an ABSENT field means a payload enqueued before the method existed; null is invalid.
    const paymentMethod = 'paymentMethod' in data ? data.paymentMethod : 'CARD';
    if (
        typeof data.subscriptionId !== 'string' ||
        typeof data.vertical !== 'string' ||
        typeof data.graceEndsAt !== 'string' ||
        !Number.isInteger(data.daysBefore) ||
        typeof data.daysBefore !== 'number' ||
        data.daysBefore <= 0 ||
        !Number.isInteger(data.deadlinesVersion) ||
        typeof data.deadlinesVersion !== 'number' ||
        data.deadlinesVersion <= 0 ||
        (paymentMethod !== 'CARD' && paymentMethod !== 'MANUAL') ||
        (data.planChangePending !== undefined && typeof data.planChangePending !== 'boolean')
    )
        throw new TypeError('Faltan datos requeridos del aviso de período de gracia');
    const endDate = new Date(data.graceEndsAt);
    if (!Number.isFinite(endDate.getTime()))
        throw new TypeError('Faltan datos requeridos del aviso de período de gracia');
    const scheduledChange = parseGraceScheduledChange({
        value: data.scheduledChange,
        errorMessage: 'Faltan datos requeridos del aviso de período de gracia'
    });
    return {
        subject: GRACE_REMINDER_SUBJECT,
        react: (
            <GraceReminder
                vertical={data.vertical}
                graceEndDate={getLocalDateString({ instant: endDate })}
                daysBefore={data.daysBefore}
                subscriptionUrl={`${siteUrl}/es/mi-cuenta/suscripcion/`}
                paymentMethod={paymentMethod}
                planChangePending={data.planChangePending === true}
                scheduledChange={scheduledChange}
            />
        )
    };
}

/** Creates the strict renderer for grace reminder outbox rows. */
export function createBillingGraceReminderRenderers(input: {
    readonly siteUrl: string;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return { 'billing.grace-reminder': ({ row }) => renderGraceReminder(row, input.siteUrl) };
}
