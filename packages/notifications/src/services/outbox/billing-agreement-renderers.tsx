import { formatNumber } from '@repo/i18n';
import { AgreementNoticeSubjectSchema } from '@repo/schemas';
import { z } from 'zod';
import { AgreementConfirmed } from '../../templates/billing/agreement-confirmed.js';
import {
    type AgreementNoticeLocale,
    AgreementNoticeLocaleSchema,
    agreementNoticeAccountCopy,
    agreementNoticeDate,
    agreementNoticeLinesWithComplements,
    agreementNoticeText
} from './agreement-notice-copy.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

const civilDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const confirmedPayloadSchema = z.strictObject({
    subscriptionId: z.string().min(1),
    locale: z.enum(AgreementNoticeLocaleSchema),
    agreement: AgreementNoticeSubjectSchema.shape.agreement,
    accountUnclaimed: z.boolean(),
    amountMinor: z.number().int().positive(),
    cycle: z.enum(['monthly', 'annual']),
    paymentMethod: z.enum(['CARD', 'MANUAL']),
    /** MANUAL only; the producer may not send it yet. */
    nextInstallment: z.strictObject({ opensOn: civilDay, lastPayableDay: civilDay }).optional()
});

/** Formats an ARS amount in centavos, without decimals when it has none. */
function agreementAmount(input: {
    readonly locale: AgreementNoticeLocale;
    readonly amountMinor: number;
}): string {
    return formatNumber({
        value: input.amountMinor / 100,
        locale: input.locale,
        options: {
            style: 'currency',
            currency: 'ARS',
            currencyDisplay: 'symbol',
            ...(input.amountMinor % 100 === 0
                ? { minimumFractionDigits: 0, maximumFractionDigits: 0 }
                : {})
        }
    });
}

function renderAgreementConfirmed(payload: unknown, siteUrl: string) {
    const parsed = confirmedPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new TypeError('Invalid agreement confirmed payload');
    const data = parsed.data;
    const { locale } = data;
    const text = (key: string, values?: Readonly<Record<string, string>>) =>
        agreementNoticeText({
            locale,
            key: `agreementConfirmed.${key}`,
            ...(values ? { values } : {})
        });
    const values = { tradeName: data.agreement.tradeName };
    const subject = text('subject', values);
    const next = data.paymentMethod === 'MANUAL' ? data.nextInstallment : undefined;
    return {
        subject,
        react: (
            <AgreementConfirmed
                locale={locale}
                subject={subject}
                heading={text('heading')}
                paragraphs={[text('intro', values)]}
                lines={agreementNoticeLinesWithComplements({
                    locale,
                    subject: data,
                    complementsIntroKey: 'agreementConfirmed.complementsIntro'
                })}
                itemsIntro={text('itemsIntro')}
                items={data.agreement.items ?? []}
                terms={[
                    text(data.cycle === 'annual' ? 'priceAnnual' : 'priceMonthly', {
                        amount: agreementAmount({ locale, amountMinor: data.amountMinor })
                    }),
                    text(data.paymentMethod === 'CARD' ? 'paymentCard' : 'paymentManual'),
                    ...(next
                        ? [
                              text('nextInstallment', {
                                  opensOn: agreementNoticeDate({ locale, value: next.opensOn }),
                                  lastPayableDay: agreementNoticeDate({
                                      locale,
                                      value: next.lastPayableDay
                                  })
                              })
                          ]
                        : [])
                ]}
                accountUnclaimed={data.accountUnclaimed}
                accountUrl={`${siteUrl.replace(/\/$/, '')}/${locale}/mi-cuenta/suscripcion/`}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
}

/** Creates the strict renderers of the mails that exist only for commercial agreements. */
export function createBillingAgreementRenderers(input: {
    readonly siteUrl: string;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        'billing.agreement-confirmed': ({ row }) =>
            renderAgreementConfirmed(row.payload, input.siteUrl)
    };
}
