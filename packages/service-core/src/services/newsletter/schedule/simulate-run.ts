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

/** Resolve a read-only edition plan for simulation. */
export async function planSimulation({
    scheduleId,
    now,
    slotAt = now,
    port,
    weeklyCap
}: {
    readonly scheduleId: string;
    readonly now: Date;
    readonly slotAt?: Date;
    readonly port: ResolveRunInput['port'];
    readonly weeklyCap?: number;
}) {
    const schedule = await readSchedule({ scheduleId });
    const version = await readCurrentVersion({ schedule });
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
    const plan = await resolveRun({
        schedule,
        version,
        bodies,
        slotAt,
        now,
        history,
        port,
        weeklyCap
    });
    return { schedule, version, bodies, plan };
}

/** Build the frozen dynamic-content shape used by both preview renderers. */
export function simulationSnapshot({
    campaign
}: {
    readonly campaign: Awaited<ReturnType<typeof planSimulation>>['plan']['campaigns'][number];
}) {
    const { bodyJson, itemsByBlock } = campaign;
    const byKey = new Map(itemsByBlock.map((block) => [block.blockKey, block]));
    const blocks = bodyJson.content.flatMap((node) => {
        const block =
            node.type === 'dynamicBlock' ? byKey.get(String(node.attrs?.blockKey)) : undefined;
        return block
            ? [
                  {
                      blockKey: block.blockKey,
                      entityType: block.entityType,
                      hidden: block.hidden,
                      itemIds: [...block.itemIds],
                      cards: Object.fromEntries(block.cards)
                  }
              ]
            : [];
    });
    return {
        blocks,
        resolvedBodyJson: blocks.length ? { version: 1, doc: bodyJson, blocks } : null
    };
}

/** Resolve and render an edition against current data without claiming or changing anything. */
export async function simulateRun({
    scheduleId,
    now,
    slotAt = now,
    port,
    renderNewsletterEmailFn,
    renderTiptapEmailFn,
    onResolved,
    weeklyCap = 2,
    subscriberService = new NewsletterSubscriberService({}, { hmacSecret: '__missing__' })
}: {
    readonly scheduleId: string;
    readonly now: Date;
    readonly slotAt?: Date;
    readonly port: ResolveRunInput['port'];
    readonly renderNewsletterEmailFn: RenderNewsletterEmailFn;
    readonly renderTiptapEmailFn: (input: { readonly content: unknown }) => string;
    readonly onResolved?: (resolved: Awaited<ReturnType<typeof planSimulation>>) => void;
    readonly weeklyCap?: number;
    readonly subscriberService?: Pick<NewsletterSubscriberService, 'getEligibleForCampaign'>;
}): Promise<Omit<NewsletterScheduleSimulationResponse, 'simulationId'>> {
    const resolved = await planSimulation({
        scheduleId,
        now,
        slotAt,
        port,
        weeklyCap
    });
    const { schedule, version, bodies, plan } = resolved;
    const contentType = NewsletterScheduleVersionSchema.shape.contentType.parse(
        version.contentType
    );
    const byLocale: NewsletterScheduleSimulationResponse['excludedByMissingLocale']['byLocale'] =
        {};
    let hasAudience = false;
    for (const locale of NewsletterScheduleLocaleSchema.options) {
        const hasBody =
            version.enabledLocales.includes(locale) &&
            bodies.some((body) => body.locale === locale);
        const audience = await subscriberService.getEligibleForCampaign({
            localeFilter: locale,
            excludeOptedOutOfScheduleId: schedule.id,
            contentType,
            ...(version.softCapPolicy === 'respect'
                ? {
                      weeklyCap,
                      deliveredReferenceAt: now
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
        if (!hasBody) byLocale[locale] = eligible;
        if (plan.campaigns.some((campaign) => campaign.locale === locale)) {
            hasAudience ||= eligible > 0;
        }
    }
    const perLocale = await Promise.all(
        plan.campaigns.map(async (campaign) => {
            const { locale, segmentKey, subject, bodyJson } = campaign;
            const { blocks, resolvedBodyJson } = simulationSnapshot({ campaign });
            const { bodyHtml } = await renderCampaignContent({
                bodyJson,
                resolvedBodyJson,
                locale,
                renderNewsletterEmailFn,
                renderTiptapEmailFn
            });
            return {
                locale,
                ...(segmentKey ? { segmentKey } : {}),
                subject,
                html: bodyHtml,
                itemsByBlock: Object.fromEntries(
                    blocks.map(({ blockKey, itemIds }) => [blockKey, itemIds])
                )
            };
        })
    );
    onResolved?.(resolved);
    return {
        versionNumber: version.versionNumber,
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
