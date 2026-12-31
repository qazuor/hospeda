import { z } from 'zod';
import { AgreementReady } from '../../templates/billing/agreement-ready.js';
import {
    AgreementNoticeLocaleSchema,
    agreementNoticeAccountCopy,
    agreementNoticeText
} from './agreement-notice-copy.js';

const payloadSchema = z.strictObject({
    agreementId: z.string().uuid(),
    versionId: z.string().uuid(),
    tradeName: z.string().min(1),
    locale: z.enum(AgreementNoticeLocaleSchema),
    accountUnclaimed: z.boolean(),
    /** True only when a title of the customer really ended: the mail then states the gap. */
    previousTitleEnded: z.boolean().optional()
});

/**
 * Renders the `billing.agreement-ready` outbox mail (HOS-4547) in the account's language. An
 * unclaimed customer gets no way into My account: they activate the account with the invitation
 * they already have.
 *
 * @throws {TypeError} When the payload is malformed
 */
export function renderAgreementReady(payload: unknown, siteUrl: string) {
    const parsed = payloadSchema.safeParse(payload);
    if (!parsed.success) throw new TypeError('Invalid agreement ready payload');
    const data = parsed.data;
    const { locale } = data;
    const text = (key: string) =>
        agreementNoticeText({
            locale,
            key: `agreementReady.${key}`,
            values: { tradeName: data.tradeName }
        });
    const subject = text('subject');
    return {
        subject,
        react: (
            <AgreementReady
                locale={locale}
                subject={subject}
                heading={text('heading')}
                paragraphs={[
                    text('intro'),
                    text('noCharge'),
                    ...(data.previousTitleEnded ? [text('noCoverage')] : []),
                    ...(data.accountUnclaimed ? [text('unclaimed')] : [])
                ]}
                accountUnclaimed={data.accountUnclaimed}
                accountUrl={`${siteUrl.replace(/\/$/, '')}/${locale}/mi-cuenta/suscripcion/`}
                {...agreementNoticeAccountCopy(locale)}
                accountCta={text('cta')}
            />
        )
    };
}
