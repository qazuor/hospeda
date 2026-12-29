import { trans } from '@repo/i18n';
import { AgreementNoticeSubjectSchema } from '@repo/schemas';
import { z } from 'zod';
import {
    AgreementManualInstallmentOpened,
    ManualInstallmentOpened
} from '../../templates/billing/manual-installment-opened.js';
import {
    agreementNoticeAccountCopy,
    agreementNoticeAmount,
    agreementNoticeDate,
    agreementNoticeLinesWithComplements,
    agreementNoticeText
} from './agreement-notice-copy.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

/** Facts the API turns into localized copy (HOS-2130). */
export interface ManualInstallmentMailCopyInput {
    readonly locale: 'es' | 'en' | 'pt';
    readonly planSlug: string;
    readonly planName: string;
    readonly amountMinor: number | null;
    readonly currency: 'ARS' | null;
    readonly dueAt: Date;
    readonly firstInstallment: boolean;
}

/** Localized copy of the mail. */
export interface ManualInstallmentMailCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
}

/** Resolves the copy without coupling notifications to an i18n package. */
export type ManualInstallmentMailCopyResolver = (
    input: ManualInstallmentMailCopyInput
) => ManualInstallmentMailCopy;

const payloadSchema = z
    .strictObject({
        manualPaymentId: z.string().min(1),
        subscriptionId: z.string().min(1),
        locale: z.enum(['es', 'en', 'pt']),
        planSlug: z.string().min(1),
        planName: z.string().min(1),
        amountMinor: z.number().int().nonnegative().nullable(),
        currency: z.literal('ARS').nullable(),
        dueAt: z.iso.datetime(),
        firstInstallment: z.boolean()
    })
    .refine((payload) => (payload.amountMinor === null) === (payload.currency === null));

/** The same mail for a commercial agreement payer: it has no plan and no `dueAt`. */
const agreementPayloadSchema = z
    .strictObject({
        manualPaymentId: z.string().min(1),
        subscriptionId: z.string().min(1),
        locale: z.enum(['es', 'en', 'pt']),
        agreement: AgreementNoticeSubjectSchema.shape.agreement,
        accountUnclaimed: z.boolean().optional(),
        amountMinor: z.number().int().nonnegative().nullable(),
        currency: z.literal('ARS').nullable(),
        /** Last day to pay, Argentina civil day. The exclusive `dueAt` is never printed. */
        lastPayableDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        /** Staff's plain text, as written; `null` when it was never set. */
        howToPay: z.string().nullable(),
        firstInstallment: z.boolean()
    })
    .refine((payload) => (payload.amountMinor === null) === (payload.currency === null));

function renderAgreementInstallment(payload: unknown, siteUrl: string) {
    const parsed = agreementPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new TypeError('Invalid manual installment opened payload');
    const data = parsed.data;
    const { locale } = data;
    const text = (key: string, values?: Readonly<Record<string, string>>) =>
        agreementNoticeText({
            locale,
            key: `manualInstallmentOpened.agreement.${key}`,
            ...(values ? { values } : {})
        });
    const values = { tradeName: data.agreement.tradeName };
    const subject = text('subject', values);
    // Same default copy as the agreement's renewal notice.
    const defaultHowToPay = agreementNoticeText({
        locale,
        key: 'renewalUpcoming.agreement.howToPayDefault'
    });
    const account = agreementNoticeAccountCopy(locale);
    return {
        subject,
        react: (
            <AgreementManualInstallmentOpened
                locale={locale}
                subject={subject}
                heading={text('heading')}
                paragraphs={[
                    text(data.firstInstallment ? 'introFirst' : 'introRenewal', values),
                    data.amountMinor === null
                        ? text('amountPending')
                        : text('amount', {
                              amount: agreementNoticeAmount({
                                  locale,
                                  amountMinor: data.amountMinor
                              })
                          }),
                    text('lastPayableDay', {
                        date: agreementNoticeDate({ locale, value: data.lastPayableDay })
                    })
                ]}
                lines={agreementNoticeLinesWithComplements({
                    locale,
                    subject: {
                        agreement: data.agreement,
                        accountUnclaimed: data.accountUnclaimed === true
                    },
                    complementsIntroKey: 'manualInstallmentOpened.agreement.complementsIntro'
                })}
                howToPayTitle={text('howToPayTitle')}
                howToPay={data.howToPay?.trim() ? data.howToPay : defaultHowToPay}
                accountUnclaimed={data.accountUnclaimed === true}
                // The activation mail only goes out once the agreement is active.
                showAccountAction={!(data.accountUnclaimed === true && data.firstInstallment)}
                accountUrl={`${siteUrl.replace(/\/$/, '')}/${locale}/mi-cuenta/suscripcion/`}
                activateAccount={account.activateAccount}
                accountCta={trans[locale]['notifications.manualInstallmentOpened.cta'] ?? ''}
            />
        )
    };
}

/** Renderer of `billing.manual-installment-opened`. */
export function createBillingManualInstallmentOpenedRenderers(input: {
    readonly siteUrl: string;
    readonly resolveCopy: ManualInstallmentMailCopyResolver;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        'billing.manual-installment-opened': ({ row }) => {
            if (row.payload && typeof row.payload === 'object' && 'agreement' in row.payload)
                return renderAgreementInstallment(row.payload, input.siteUrl);
            const parsed = payloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid manual installment opened payload');
            const {
                manualPaymentId: _manualPaymentId,
                subscriptionId: _subscriptionId,
                ...facts
            } = parsed.data;
            const copy = input.resolveCopy({ ...facts, dueAt: new Date(facts.dueAt) });
            return {
                subject: copy.subject,
                react: (
                    <ManualInstallmentOpened
                        {...copy}
                        baseUrl={input.siteUrl.replace(/\/$/, '')}
                        locale={parsed.data.locale}
                    />
                )
            };
        }
    };
}
