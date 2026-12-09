import type { DynamicBlockConfig, NewsletterPreviewSelection } from '@repo/schemas';
import {
    NewsletterDocumentSchema,
    NewsletterScheduleLocaleSchema,
    PermissionEnum
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { serviceLogger } from '../../../utils/service-logger.js';
import { createSystemActor } from '../../../utils/system-actor.js';
import type { DynamicSourcePort } from '../dynamic/dynamic-source.port.js';
import type { ResolutionReport } from '../dynamic/resolution.types.js';
import { resolveBlocks } from '../dynamic/resolve-blocks.js';
import type { NewsletterCampaignService } from '../newsletter-campaign.service.js';
import { loadBlockHistory } from './dedup-history.js';
import { bindEditionPort } from './edition-port.js';
import { materializeBody } from './materialize-body.js';
import { bindAudience, planRoleSegments } from './role-segments.js';
import { extractSentItems, finalizeRun, mergeSentItems } from './run-finalize.js';
import {
    cancelEmptyDraft,
    commitRun,
    readSentSnapshot,
    transitionRun
} from './schedule-run.repository.js';
import type { PlannedCampaign, ResolveRunInput, RunPlan } from './schedule-run.types.js';

const isWhatsNew = ({ entityType }: DynamicBlockConfig) => entityType === 'WHATS_NEW';

/** Resolve shared listings once and What’s New against each locale's own edition window. */
export async function resolveRun({
    schedule,
    version,
    bodies,
    slotAt,
    now,
    history,
    port,
    weeklyCap,
    editionPorts = new Map<PlannedCampaign['locale'], DynamicSourcePort>()
}: ResolveRunInput & {
    readonly editionPorts?: Map<PlannedCampaign['locale'], DynamicSourcePort>;
}): Promise<RunPlan> {
    const locales = version.enabledLocales.map((locale) =>
        NewsletterScheduleLocaleSchema.parse(locale)
    );
    const newsBlocks = version.blocks.filter(isWhatsNew);
    const segmented =
        version.segmentBy === 'roles'
            ? await planRoleSegments({
                  schedule,
                  version,
                  bodies,
                  slotAt,
                  now,
                  history,
                  port,
                  weeklyCap,
                  editionPorts
              })
            : undefined;
    const shared = await resolveBlocks({
        blocks: segmented ? [] : version.blocks.filter((block) => !isWhatsNew(block)),
        phase: 'generate',
        now,
        history,
        locales,
        port
    });
    const warnings: string[] = [];
    const campaigns: PlannedCampaign[] = [];
    let skippedBelowMin = shared.decision === 'skip_run';
    let report = shared.report;
    const suffix = ` · ${getLocalDateString({ instant: slotAt })}`;
    const title = `${[...schedule.name].slice(0, 120 - suffix.length).join('')}${suffix}`;
    for (const locale of locales) {
        const body = bodies.find((body) => body.locale === locale);
        if (!body) {
            warnings.push(`locale_without_body:${locale}`);
            continue;
        }
        const draft = () => ({
            locale,
            title,
            subject: body.subject,
            publicName: body.publicName,
            bodyJson: materializeBody({
                bodyJson: NewsletterDocumentSchema.parse(body.bodyJson),
                blocks: version.blocks
            })
        });
        if (segmented) {
            const audience = segmented.find((segment) => segment.locale === locale);
            skippedBelowMin ||= audience?.belowMin ?? false;
            for (const [segmentKey, segment] of audience?.segments ?? []) {
                if (!campaigns.length) report = segment.resolution.report;
                campaigns.push({
                    ...draft(),
                    segmentKey,
                    recipientIds: segment.recipientIds,
                    audienceRoles: segment.audienceRoles,
                    itemsByBlock: segment.resolution.blocks
                });
            }
            continue;
        }
        if (shared.decision === 'skip_run') continue;
        let itemsByBlock = shared.blocks;
        if (newsBlocks.length) {
            const editionPort = bindEditionPort({ schedule, locale, slotAt, port });
            editionPorts.set(locale, editionPort);
            const news = await resolveBlocks({
                blocks: newsBlocks,
                phase: 'generate',
                now,
                history: [],
                locales: [locale],
                port: editionPort
            });
            const reports = [...shared.report.blocks, ...news.report.blocks];
            const blocks = [...shared.blocks, ...news.blocks];
            if (campaigns.length === 0) report = { blocks: reports };
            if (news.decision === 'skip_run') {
                skippedBelowMin = true;
                warnings.push(`below_min:${locale}`);
                continue;
            }
            itemsByBlock = blocks;
        }
        campaigns.push({
            ...draft(),
            segmentKey: '',
            itemsByBlock
        });
    }
    const statusReason =
        campaigns.length > 0 ? null : skippedBelowMin ? 'below_min' : 'no_audience';
    return {
        scheduleId: schedule.id,
        versionId: version.id,
        slotAt,
        createdBy: schedule.createdBy,
        contentType: version.contentType,
        decision: statusReason ? 'skip_run' : 'send',
        statusReason,
        report,
        warnings,
        campaigns
    };
}

/** Dependencies for executing an already claimed auto run. */
export interface ExecuteRunInput extends Omit<ResolveRunInput, 'history'> {
    readonly runId: string;
    readonly createCampaignService: (input: {
        readonly port: DynamicSourcePort;
        readonly now: Date;
    }) => Pick<NewsletterCampaignService, 'send'>;
}

/** Execute one claimed run, revalidate through campaign dispatch, and never retry a send. */
export async function executeRun(input: ExecuteRunInput) {
    const { runId, schedule, version, now } = input;
    let from: 'claimed' | 'generated' = 'claimed';
    let plan: RunPlan | undefined;
    let warnings: string[] = [];
    let draftIds: string[] = [];
    let history: ResolveRunInput['history'] = [];
    let first: ReturnType<typeof extractSentItems> | undefined;
    let sentItems: ReturnType<typeof extractSentItems>['items'] | undefined;
    let firstQueuedCampaignId: string | undefined;
    let acknowledgedReport: ResolutionReport | undefined;
    const localeReports: Partial<Record<PlannedCampaign['locale'], ResolutionReport>> = {};
    try {
        if (version.sendMode !== 'auto') throw new Error('Run is not automatic');
        const maxEditions = Math.max(
            0,
            ...version.blocks.map((block) => block.excludeRecentEditions)
        );
        history = await loadBlockHistory({
            scheduleId: schedule.id,
            maxEditions,
            beforeSlotAt: input.slotAt
        });
        const editionPorts = new Map<PlannedCampaign['locale'], DynamicSourcePort>();
        plan = await resolveRun({ ...input, history, editionPorts });
        warnings = [...plan.warnings];
        const committed = await commitRun({ plan, runId, now });
        if (committed.status !== 'generated') return { status: committed.status } as const;
        from = 'generated';
        draftIds = committed.drafts.map(({ id }) => id);
        const campaignService = editionPorts.size
            ? undefined
            : input.createCampaignService({ port: input.port, now });
        const actor = createSystemActor({
            jobId: 'newsletter.schedule.tick',
            permissions: [PermissionEnum.NEWSLETTER_CAMPAIGN_SEND]
        });
        let previewSelection: NewsletterPreviewSelection | undefined;
        let unconfirmedLocale: PlannedCampaign['locale'] | undefined;
        let segmentDispatchFailed = false;
        for (const { id, campaign } of committed.drafts) {
            const editionPort = editionPorts.get(campaign.locale);
            const dispatcher =
                campaignService ??
                input.createCampaignService({
                    port: campaign.audienceRoles
                        ? bindAudience({
                              port: editionPort ?? input.port,
                              roles: campaign.audienceRoles
                          })
                        : (editionPort ?? input.port),
                    now
                });
            const sharedSelection = new Map(previewSelection?.map((item) => [item.blockKey, item]));
            const dispatchInput = {
                id,
                ...(campaign.recipientIds ? { recipientIds: campaign.recipientIds } : {}),
                previewSelection: campaign.itemsByBlock.map(
                    ({ blockKey, entityType, itemIds, hidden }) => ({
                        blockKey,
                        itemIds:
                            campaign.segmentKey && hidden
                                ? []
                                : ((campaign.segmentKey || entityType === 'WHATS_NEW'
                                      ? undefined
                                      : sharedSelection.get(blockKey)?.itemIds) ?? [...itemIds])
                    })
                ),
                history
            };
            let result: Awaited<ReturnType<typeof dispatcher.send>> | undefined;
            try {
                result = await dispatcher.send(actor, dispatchInput);
            } catch (error) {
                if (!campaign.segmentKey) throw error;
            }
            if (result?.error?.reason === 'QUEUE_HANDOFF_UNCONFIRMED') {
                // Reservations already committed; stale recovery owns the next attempt.
                if (campaign.segmentKey) {
                    unconfirmedLocale ??= campaign.locale;
                    continue;
                }
                return { status: 'queue_handoff_unconfirmed', locale: campaign.locale } as const;
            }
            if (result?.error || !result?.data) {
                if (!campaign.segmentKey) throw new Error('Schedule campaign dispatch failed');
                segmentDispatchFailed = true;
                warnings.push(`segment_dispatch_failed:${campaign.locale}:${campaign.segmentKey}`);
                serviceLogger.warn(
                    { runId, locale: campaign.locale, segmentKey: campaign.segmentKey },
                    'Newsletter segment dispatch failed; recipients may miss this edition'
                );
                continue;
            }
            if (result.data.enqueued === 0) {
                if (!(await cancelEmptyDraft({ id, runId, now })))
                    throw new Error('Schedule draft could not be cancelled');
                warnings.push(`no_eligible_subscribers:${campaign.locale}`);
                continue;
            }
            if (!firstQueuedCampaignId) {
                firstQueuedCampaignId = id;
                acknowledgedReport = result.data.resolutionReport;
            }
            if (result.data.resolutionReport) {
                localeReports[campaign.locale] = result.data.resolutionReport;
            }
            const snapshot = await readSentSnapshot({ id, runId });
            const sent = extractSentItems({ snapshot, runId, blocks: version.blocks, history });
            if (campaign.segmentKey)
                sentItems = mergeSentItems({ groups: [sentItems ?? [], sent.items] });
            if (!first) {
                first = sent;
                previewSelection = sent.selection;
            } else if (
                !campaign.segmentKey &&
                JSON.stringify(sent.items) !== JSON.stringify(first.items)
            ) {
                warnings.push(`sent_items_mismatch:${campaign.locale}`);
            }
        }
        // Stale recovery must retain ambiguous reservations. Otherwise finalize after
        // all segments have been attempted; acknowledged siblings retain their snapshots.
        if (unconfirmedLocale)
            return { status: 'queue_handoff_unconfirmed', locale: unconfirmedLocale } as const;
        return await finalizeRun({
            runId,
            scheduleId: schedule.id,
            now,
            slotAt: input.slotAt,
            items: sentItems ?? first?.items,
            report: { ...(acknowledgedReport ?? plan.report), localeReports },
            warnings,
            ...(segmentDispatchFailed
                ? {
                      failure: {
                          draftIds,
                          firstQueuedCampaignId,
                          history,
                          blocks: version.blocks,
                          segmented: true
                      }
                  }
                : {})
        });
    } catch {
        if (from === 'generated' && plan) {
            return finalizeRun({
                runId,
                scheduleId: schedule.id,
                now,
                slotAt: input.slotAt,
                items: sentItems ?? first?.items,
                report: { ...(acknowledgedReport ?? plan.report), localeReports },
                warnings,
                failure: {
                    draftIds,
                    firstQueuedCampaignId,
                    history,
                    blocks: version.blocks,
                    segmented: version.segmentBy === 'roles'
                }
            });
        }
        const updated = await transitionRun({
            id: runId,
            from,
            to: 'failed',
            claim: { scheduleId: schedule.id, versionId: version.id, slotAt: input.slotAt },
            patch: {
                updatedAt: now,
                finishedAt: now,
                warnings,
                report: { ...plan?.report, error: 'Newsletter schedule run failed' }
            }
        });
        return { status: updated ? ('failed' as const) : ('lost' as const) };
    }
}
