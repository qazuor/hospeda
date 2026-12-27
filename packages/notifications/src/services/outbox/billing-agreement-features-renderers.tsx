import { formatNumber, trans } from '@repo/i18n';
import { AgreementNoticeSubjectSchema, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { z } from 'zod';
import { AgreementFeaturesAdded } from '../../templates/billing/agreement-features-added.js';
import {
    type AgreementNoticeLocale,
    AgreementNoticeLocaleSchema,
    agreementNoticeAccountCopy,
    agreementNoticeText
} from './agreement-notice-copy.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

/** The producer resolves `label` when it enqueues: the mail never translates a catalog key. */
const additionSchema = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('FEATURE'),
        label: z.string().trim().min(1),
        value: z.number().int().nonnegative().nullable()
    }),
    z.strictObject({
        kind: z.literal('LIMIT'),
        label: z.string().trim().min(1),
        value: z.number().int().nonnegative()
    })
]);

const payloadSchema = z.strictObject({
    locale: z.enum(AgreementNoticeLocaleSchema),
    tradeName: AgreementNoticeSubjectSchema.shape.agreement.shape.tradeName,
    accountUnclaimed: AgreementNoticeSubjectSchema.shape.accountUnclaimed,
    lines: z
        .array(
            z.strictObject({
                vertical: z.string().trim().min(1),
                additions: z.array(additionSchema).min(1)
            })
        )
        .min(1)
});

function additionText(input: {
    readonly locale: AgreementNoticeLocale;
    readonly addition: z.infer<typeof additionSchema>;
}): string {
    const { label, value } = input.addition;
    if (value === null) return label;
    const shown =
        value === UNLIMITED_LIMIT_VALUE
            ? agreementNoticeText({
                  locale: input.locale,
                  key: 'agreementFeaturesAdded.unlimited'
              })
            : formatNumber({ value, locale: input.locale });
    return `${label}: ${shown}`;
}

function renderFeaturesAdded(payload: unknown, siteUrl: string) {
    const parsed = payloadSchema.safeParse(payload);
    if (!parsed.success) throw new TypeError('Invalid agreement features added payload');
    const data = parsed.data;
    const { locale } = data;
    const values = { tradeName: data.tradeName };
    const text = (key: string) =>
        agreementNoticeText({ locale, key: `agreementFeaturesAdded.${key}`, values });
    const subject = text('subject');
    return {
        subject,
        react: (
            <AgreementFeaturesAdded
                locale={locale}
                subject={subject}
                heading={text('heading')}
                paragraphs={[text('intro')]}
                features={data.lines.map((line) => {
                    const vertical =
                        trans[locale][`notifications.agreementNotices.verticals.${line.vertical}`];
                    if (!vertical) throw new TypeError('Unknown vertical in agreement features');
                    return {
                        vertical,
                        additions: line.additions.map((addition) =>
                            additionText({ locale, addition })
                        )
                    };
                })}
                samePrice={text('samePrice')}
                accountUnclaimed={data.accountUnclaimed}
                accountUrl={`${siteUrl.replace(/\/$/, '')}/${locale}/mi-cuenta/suscripcion/`}
                activateAccount={agreementNoticeAccountCopy(locale).activateAccount}
                accountCta={text('cta')}
            />
        )
    };
}

/** Creates the strict renderer of the "your plan gained features" mail of an agreement. */
export function createBillingAgreementFeaturesRenderers(input: {
    readonly siteUrl: string;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        'billing.agreement-features-added': ({ row }) =>
            renderFeaturesAdded(row.payload, input.siteUrl)
    };
}
