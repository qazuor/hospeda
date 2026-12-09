import type { NewsletterScheduleSimulationResponse } from '@repo/schemas';
import {
    NewsletterScheduleLocaleSchema,
    NewsletterScheduleVersionSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../../types/index.js';
import type { RenderNewsletterEmailFn } from '../dynamic/render-campaign-content.js';
import { renderCampaignContent } from '../dynamic/render-campaign-content.js';
import { NewsletterSubscriberService } from '../newsletter-subscriber.service.js';
import { loadBlockHistory } from './dedup-history.js';
import {
    readCurrentVersion,
    readSchedule,
    readScheduleBodies
} from './newsletter-schedule.repository.js';
import { resolveRun } from './schedule-run.engine.js';
import type { ResolveRunInput } from './schedule-run.types.js';

/** Resolve and render an edition against current data without claiming or changing anything. */
export async function simulateRun({
    scheduleId,
    now,
    slotAt = now,
    port,
    renderNewsletterEmailFn,
    renderTiptapEmailFn,
    softCapDays = 7,
    subscriberService = new NewsletterSubscriberService({}, { hmacSecret: '__missing__' })
}: {
    readonly scheduleId: string;
    readonly now: Date;
    readonly slotAt?: Date;
    readonly port: ResolveRunInput['port'];
    readonly renderNewsletterEmailFn: RenderNewsletterEmailFn;
    readonly renderTiptapEmailFn: (input: { readonly content: unknown }) => string;
    readonly softCapDays?: number;
    readonly subscriberService?: Pick<NewsletterSubscriberService, 'getEligibleForCampaign'>;
}): Promise<NewsletterScheduleSimulationResponse> {
    const schedule = await readSchedule({ scheduleId });
    const version = await readCurrentVersion({ schedule });
    const contentType = NewsletterScheduleVersionSchema.shape.contentType.parse(
        version.contentType
    );
    const [bodies, history] = await Promise.all([
        readScheduleBodies({ versionId: version.id }),
        loadBlockHistory({
            scheduleId,
            maxEditions: Math.max(
                0,
                ...version.blocks.map(({ excludeRecentEditions }) => excludeRecentEditions)
            ),
            beforeSlotAt: slotAt
        })
    ]);
    const plan = await resolveRun({ schedule, version, bodies, slotAt, now, history, port });
    const byLocale: NewsletterScheduleSimulationResponse['excludedByMissingLocale']['byLocale'] =
        {};
    let hasAudience = false;
    for (const locale of NewsletterScheduleLocaleSchema.options) {
        const enabled = version.enabledLocales.includes(locale);
        if (enabled && !plan.campaigns.some((campaign) => campaign.locale === locale)) continue;
        const audience = await subscriberService.getEligibleForCampaign({
            localeFilter: locale,
            contentType,
            ...(version.softCapPolicy === 'respect'
                ? {
                      softCapWindowDays: softCapDays,
                      excludeScheduleId: scheduleId,
                      deliveredReferenceAt: slotAt
                  }
                : {})
        });
        if (audience.error || !audience.data) {
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Schedule audience lookup failed'
            );
        }
        const eligible = audience.data.eligibleIds.length;
        if (enabled) hasAudience ||= eligible > 0;
        else byLocale[locale] = eligible;
    }
    const perLocale = await Promise.all(
        plan.campaigns.map(async ({ locale, subject, bodyJson, itemsByBlock }) => {
            const byKey = new Map(itemsByBlock.map((block) => [block.blockKey, block]));
            const blocks = bodyJson.content.flatMap((node) => {
                const block =
                    node.type === 'dynamicBlock'
                        ? byKey.get(String(node.attrs?.blockKey))
                        : undefined;
                return block
                    ? [
                          {
                              blockKey: block.blockKey,
                              hidden: block.hidden,
                              itemIds: [...block.itemIds],
                              cards: Object.fromEntries(block.cards)
                          }
                      ]
                    : [];
            });
            const { bodyHtml } = await renderCampaignContent({
                bodyJson,
                resolvedBodyJson: blocks.length ? { version: 1, doc: bodyJson, blocks } : null,
                locale,
                renderNewsletterEmailFn,
                renderTiptapEmailFn
            });
            return {
                locale,
                subject,
                html: bodyHtml,
                itemsByBlock: Object.fromEntries(
                    blocks.map(({ blockKey, itemIds }) => [blockKey, itemIds])
                )
            };
        })
    );
    return {
        perLocale,
        report: {
            blocks: plan.report.blocks.map((block) => ({
                ...block,
                candidates: [...block.candidates],
                dropped: [...block.dropped]
            }))
        },
        warnings: [...plan.warnings],
        wouldSkip: plan.statusReason
            ? { reason: plan.statusReason }
            : hasAudience
              ? null
              : { reason: 'no_audience' },
        nextSlotHasSkipNextRun: schedule.skipNextRun,
        excludedByMissingLocale: {
            byLocale,
            total: Object.values(byLocale).reduce((sum, count) => sum + count, 0)
        }
    };
}
