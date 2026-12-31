import { buildAdminPanelUrl } from '@repo/config';
import { z } from 'zod';
import { AgreementCustomerResponse } from '../../templates/billing/agreement-customer-response.js';
import { AgreementInterest } from '../../templates/billing/agreement-interest.js';
import { agreementNoticeText } from './agreement-notice-copy.js';

const payloadSchema = z.strictObject({
    agreementId: z.string().uuid(),
    versionId: z.string().uuid(),
    tradeName: z.string().min(1),
    locale: z.enum(['es', 'en', 'pt']),
    message: z.string().min(1).max(2000).optional()
});

/**
 * Render the staff response in its locale. Its button opens the subscriptions list: the panel
 * has no agreement detail route yet.
 */
export function renderAgreementCustomerResponse(input: {
    readonly payload: unknown;
    readonly kind: 'adjustment' | 'interest' | 'withdrew';
    readonly adminUrl?: string;
}) {
    const parsed = payloadSchema.safeParse(input.payload);
    if (!parsed.success) throw new TypeError('Invalid agreement customer response payload');
    const data = parsed.data;
    if (input.kind === 'adjustment' && !data.message)
        throw new TypeError('Missing adjustment message');
    const text = (key: string) =>
        agreementNoticeText({
            locale: data.locale,
            key: `agreementCustomerResponse.${key}`,
            values: { tradeName: data.tradeName }
        });
    const subject = text(`${input.kind}Subject`);
    const Template = input.kind === 'interest' ? AgreementInterest : AgreementCustomerResponse;
    return {
        subject,
        react: (
            <Template
                locale={data.locale}
                subject={subject}
                paragraphs={[text(`${input.kind}Body`), ...(data.message ? [data.message] : [])]}
                actionLabel={text('action')}
                panelHref={
                    input.adminUrl
                        ? buildAdminPanelUrl({
                              adminUrl: input.adminUrl,
                              target: { screen: 'subscriptions' }
                          })
                        : undefined
                }
            />
        )
    };
}
