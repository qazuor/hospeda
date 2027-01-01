import { AgreementNoticeSubjectSchema } from '@repo/schemas';
import { z } from 'zod';
import { AgreementConfirmed } from '../../templates/billing/agreement-confirmed.js';
import { AgreementLinkUsed } from '../../templates/billing/agreement-link-used.js';
import { AgreementPriceDecreased } from '../../templates/billing/agreement-price-decreased.js';
import { renderAgreementCustomerResponse } from './agreement-customer-response-renderer.js';
import {
    AgreementNoticeLocaleSchema,
    agreementNoticeAccountCopy,
    agreementNoticeAmount,
    agreementNoticeDate,
    agreementNoticeLines,
    agreementNoticeLinesWithComplements,
    agreementNoticeText
} from './agreement-notice-copy.js';
import { renderAgreementReady } from './agreement-ready-renderer.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

const civilDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const confirmedPayloadSchema = z.strictObject({
    subscriptionId: z.string().min(1),
    locale: z.enum(AgreementNoticeLocaleSchema),
    agreement: AgreementNoticeSubjectSchema.shape.agreement,
    accountUnclaimed: AgreementNoticeSubjectSchema.shape.accountUnclaimed,
    amountMinor: z.number().int().positive(),
    cycle: z.enum(['monthly', 'annual']),
    paymentMethod: z.enum(['CARD', 'MANUAL']),
    /** MANUAL only; the producer may not send it yet. */
    nextInstallment: z.strictObject({ opensOn: civilDay, lastPayableDay: civilDay }).optional()
});

const linkUsedPayloadSchema = z.strictObject({
    subscriptionId: z.string().min(1),
    locale: z.enum(AgreementNoticeLocaleSchema),
    agreement: AgreementNoticeSubjectSchema.shape.agreement,
    accountUnclaimed: AgreementNoticeSubjectSchema.shape.accountUnclaimed,
    /** The activation day (market-local civil day), the only date the mail states. */
    authorizedOn: civilDay
});

const priceDecreasedPayloadSchema = z.strictObject({
    agreementId: z.string().min(1),
    locale: z.enum(AgreementNoticeLocaleSchema),
    agreement: AgreementNoticeSubjectSchema.shape.agreement,
    accountUnclaimed: AgreementNoticeSubjectSchema.shape.accountUnclaimed,
    oldAmountMinor: z.number().int().positive(),
    newAmountMinor: z.number().int().positive(),
    /** Day of the first charge with the new amount (market-local); `null` when it is not known. */
    fromChargeOn: civilDay.nullable()
});

function renderAgreementPriceDecreased(payload: unknown, siteUrl: string) {
    const parsed = priceDecreasedPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new TypeError('Invalid agreement price decreased payload');
    const data = parsed.data;
    const { locale } = data;
    const text = (key: string, values?: Readonly<Record<string, string>>) =>
        agreementNoticeText({
            locale,
            key: `agreementPriceDecreased.${key}`,
            ...(values ? { values } : {})
        });
    const values = { tradeName: data.agreement.tradeName };
    const amounts = {
        oldAmount: agreementNoticeAmount({ locale, amountMinor: data.oldAmountMinor }),
        newAmount: agreementNoticeAmount({ locale, amountMinor: data.newAmountMinor })
    };
    const subject = text('subject', values);
    return {
        subject,
        react: (
            <AgreementPriceDecreased
                locale={locale}
                subject={subject}
                heading={text('heading')}
                paragraphs={[
                    text('intro', values),
                    text('amounts', amounts),
                    data.fromChargeOn === null
                        ? text('fromNextCharge')
                        : text('fromChargeOn', {
                              date: agreementNoticeDate({ locale, value: data.fromChargeOn })
                          })
                ]}
                lines={agreementNoticeLines({ locale, subject: data })}
                accountUnclaimed={data.accountUnclaimed}
                accountUrl={`${siteUrl.replace(/\/$/, '')}/${locale}/mi-cuenta/suscripcion/`}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
}

function renderAgreementLinkUsed(payload: unknown) {
    const parsed = linkUsedPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new TypeError('Invalid agreement link used payload');
    const data = parsed.data;
    const { locale } = data;
    const text = (key: string, values?: Readonly<Record<string, string>>) =>
        agreementNoticeText({
            locale,
            key: `agreementLinkUsed.${key}`,
            ...(values ? { values } : {})
        });
    const values = {
        tradeName: data.agreement.tradeName,
        date: agreementNoticeDate({ locale, value: data.authorizedOn })
    };
    const subject = text('subject', values);
    return {
        subject,
        react: (
            <AgreementLinkUsed
                locale={locale}
                subject={subject}
                heading={text('heading')}
                paragraphs={[text('intro', values), text('notRecognized')]}
                accountUnclaimed={data.accountUnclaimed}
                {...agreementNoticeAccountCopy(locale)}
            />
        )
    };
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
                        amount: agreementNoticeAmount({ locale, amountMinor: data.amountMinor })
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
    readonly adminUrl?: string;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        'billing.agreement-adjustment-requested': ({ row }) =>
            renderAgreementCustomerResponse({
                payload: row.payload,
                kind: 'adjustment',
                adminUrl: input.adminUrl
            }),
        'billing.agreement-customer-withdrew': ({ row }) =>
            renderAgreementCustomerResponse({
                payload: row.payload,
                kind: 'withdrew',
                adminUrl: input.adminUrl
            }),
        'billing.agreement-interest-recorded': ({ row }) =>
            renderAgreementCustomerResponse({
                payload: row.payload,
                kind: 'interest',
                adminUrl: input.adminUrl
            }),
        'billing.agreement-confirmed': ({ row }) =>
            renderAgreementConfirmed(row.payload, input.siteUrl),
        'billing.agreement-link-used': ({ row }) => renderAgreementLinkUsed(row.payload),
        'billing.agreement-ready': ({ row }) => renderAgreementReady(row.payload, input.siteUrl),
        'billing.agreement-price-decreased': ({ row }) =>
            renderAgreementPriceDecreased(row.payload, input.siteUrl)
    };
}
