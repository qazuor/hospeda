import {
    type SendTestEmailFromContent,
    type SendTestEmailFromContentInput,
    ServiceErrorCode
} from '@repo/schemas';
import { buildNewsletterUnsubscribePageUrl } from '@repo/utils';
import type { ServiceOutput } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import { buildCampaignTestSendAttribution } from '../newsletter-attribution.js';
import type { INewsletterDeliveryService } from '../newsletter-campaign.service.js';
import type {
    BuildCampaignReactElementFn,
    SingleEmailTransport
} from '../newsletter-delivery.service.js';
import { resolveCampaignContent } from './campaign-content.js';
import type { DynamicSourcePort } from './dynamic-source.port.js';
import { type RenderNewsletterEmailFn, renderCampaignContent } from './render-campaign-content.js';

export { type SendTestEmailFromContentInput, SendTestEmailFromContentSchema } from '@repo/schemas';

/** Resolve a campaign's current draft for preview, preserving the legacy static path. */
export async function resolveAndSendCampaignTest(input: {
    readonly campaign: SendTestEmailFromContentInput['campaign'] & {
        readonly localeFilter: string;
        readonly runId: string | null;
        readonly resolvedBodyJson: unknown;
    };
    readonly toEmail: string;
    readonly port?: DynamicSourcePort;
    readonly deliveryService: INewsletterDeliveryService;
}): Promise<ServiceOutput<{ sentTo: string }>> {
    const { campaign, toEmail, port, deliveryService } = input;
    const resolvedBodyJson = await resolveCampaignContent({
        doc: campaign.bodyJson,
        port,
        runSnapshot: campaign.runId == null ? undefined : { bodyJson: campaign.resolvedBodyJson },
        now: new Date()
    });
    if (!resolvedBodyJson)
        return deliveryService.sendTestEmail({ campaignId: campaign.id, toEmail });
    return deliveryService.sendTestEmailFromContent({
        campaign,
        resolvedBodyJson,
        toEmail,
        locale:
            campaign.localeFilter === 'en' || campaign.localeFilter === 'pt'
                ? campaign.localeFilter
                : 'es'
    });
}

/** Render supplied content and send one preview, without any database access. */
export async function sendContentTestEmail(input: {
    readonly content: SendTestEmailFromContent;
    readonly siteUrl: string;
    readonly scheduleOptOut?: Parameters<BuildCampaignReactElementFn>[0]['scheduleOptOut'];
    readonly emailTransport?: SingleEmailTransport;
    readonly buildCampaignReactElementFn?: BuildCampaignReactElementFn;
    readonly renderNewsletterEmailFn?: RenderNewsletterEmailFn;
    readonly renderTiptapEmailFn: (input: { content: unknown }) => string;
}): Promise<{ sentTo: string }> {
    if (!input.emailTransport || !input.buildCampaignReactElementFn) {
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            'Preview transport and template builder must be configured',
            undefined,
            input.emailTransport
                ? 'CAMPAIGN_REACT_BUILDER_NOT_CONFIGURED'
                : 'EMAIL_TRANSPORT_NOT_CONFIGURED'
        );
    }
    const { campaign, toEmail, locale, resolvedBodyJson } = input.content;
    const rendered = await renderCampaignContent({
        bodyJson: campaign.bodyJson,
        resolvedBodyJson,
        locale,
        renderNewsletterEmailFn: input.renderNewsletterEmailFn,
        renderTiptapEmailFn: input.renderTiptapEmailFn
    });
    const react = input.buildCampaignReactElementFn({
        subject: campaign.subject,
        ...rendered,
        unsubscribeUrl: buildNewsletterUnsubscribePageUrl({ siteUrl: input.siteUrl, locale }),
        scheduleOptOut: input.scheduleOptOut,
        isTest: true
    });
    await input.emailTransport.send({
        to: toEmail,
        subject: `[PRUEBA] ${campaign.subject}`,
        react,
        attribution: buildCampaignTestSendAttribution({ campaign })
    });
    return { sentTo: toEmail };
}
