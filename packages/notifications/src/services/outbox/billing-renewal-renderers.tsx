import type { EmailOutboxRow } from '@repo/db';
import {
    AgreementRenewalUpcoming,
    RENEWAL_UPCOMING_SUBJECT,
    RenewalUpcoming
} from '../../templates/billing/renewal-upcoming.js';
import {
    agreementNoticeAccountCopy,
    agreementNoticeDate,
    agreementNoticeLines,
    agreementNoticeLocaleOf,
    agreementNoticeSubjectOf,
    agreementNoticeText
} from './agreement-notice-copy.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

function objectPayload(row: EmailOutboxRow): Record<string, unknown> {
    const payload: unknown = row.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('Faltan datos requeridos del aviso de renovación');
    }
    return payload as Record<string, unknown>;
}

function renewalUpcoming(row: EmailOutboxRow, siteUrl: string) {
    const data = objectPayload(row);
    if ('agreement' in data) {
        const subjectData = agreementNoticeSubjectOf(data);
        const locale = agreementNoticeLocaleOf(data.locale);
        const paymentMethod = data.paymentMethod;
        if (
            typeof data.subscriptionId !== 'string' ||
            typeof data.renewalDate !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(data.renewalDate) ||
            typeof data.daysBefore !== 'number' ||
            !Number.isInteger(data.daysBefore) ||
            data.daysBefore <= 0 ||
            (paymentMethod !== 'CARD' && paymentMethod !== 'MANUAL')
        )
            throw new TypeError('Faltan datos requeridos del aviso de renovación');
        // MANUAL names the day the installment is payable until (AC-16.2): the producer sends it
        // formatted as a day; the renderer never computes it. `howToPay` may be empty.
        if (
            paymentMethod === 'MANUAL' &&
            (typeof data.lastPayableDay !== 'string' ||
                !/^\d{4}-\d{2}-\d{2}$/.test(data.lastPayableDay) ||
                (data.howToPay !== undefined && typeof data.howToPay !== 'string'))
        )
            throw new TypeError('Faltan datos requeridos del aviso de renovación');
        const values = {
            tradeName: subjectData.agreement.tradeName,
            date: agreementNoticeDate({ locale, value: data.renewalDate })
        };
        const subject = agreementNoticeText({
            locale,
            key: 'renewalUpcoming.agreement.subject',
            values
        });
        const isManual = paymentMethod === 'MANUAL';
        const howToPay =
            typeof data.howToPay === 'string' && data.howToPay.trim() !== ''
                ? data.howToPay
                : agreementNoticeText({
                      locale,
                      key: 'renewalUpcoming.agreement.howToPayDefault'
                  });
        const paragraphs = isManual
            ? [
                  agreementNoticeText({
                      locale,
                      key: 'renewalUpcoming.agreement.manualBody',
                      values: {
                          ...values,
                          lastPayableDay: agreementNoticeDate({
                              locale,
                              value: data.lastPayableDay as string
                          })
                      }
                  }),
                  agreementNoticeText({
                      locale,
                      key: 'renewalUpcoming.agreement.manualHowToPay',
                      values: { ...values, howToPay }
                  })
              ]
            : [
                  agreementNoticeText({ locale, key: 'renewalUpcoming.agreement.body', values }),
                  agreementNoticeText({ locale, key: 'renewalUpcoming.agreement.card', values })
              ];
        const accountCopy = agreementNoticeAccountCopy(locale);
        return {
            subject,
            react: (
                <AgreementRenewalUpcoming
                    locale={locale}
                    subject={subject}
                    heading={agreementNoticeText({
                        locale,
                        key: 'renewalUpcoming.agreement.heading'
                    })}
                    paragraphs={paragraphs}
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
        typeof data.planName !== 'string' ||
        data.planName.trim() === '' ||
        typeof data.renewalDate !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(data.renewalDate) ||
        typeof data.daysBefore !== 'number' ||
        !Number.isInteger(data.daysBefore) ||
        data.daysBefore <= 0 ||
        (paymentMethod !== 'CARD' && paymentMethod !== 'MANUAL')
    )
        throw new TypeError('Faltan datos requeridos del aviso de renovación');

    return {
        subject: RENEWAL_UPCOMING_SUBJECT,
        react: (
            <RenewalUpcoming
                planName={data.planName}
                renewalDate={data.renewalDate}
                daysBefore={data.daysBefore}
                paymentMethod={paymentMethod}
            />
        )
    };
}

/** Builds the PLAZO:13 renewal notice renderer for the production sender. */
export function createBillingRenewalRenderers(input: {
    readonly siteUrl: string;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return { 'billing.renewal-upcoming': ({ row }) => renewalUpcoming(row, input.siteUrl) };
}
