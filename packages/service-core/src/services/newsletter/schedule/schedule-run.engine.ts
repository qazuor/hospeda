import type { NewsletterPreviewSelection } from '@repo/schemas';
import {
    NewsletterDocumentSchema,
    NewsletterScheduleLocaleSchema,
    PermissionEnum
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { createSystemActor } from '../../../utils/system-actor.js';
import type { DynamicSourcePort } from '../dynamic/dynamic-source.port.js';
import type { ResolutionReport } from '../dynamic/resolution.types.js';
import { resolveBlocks } from '../dynamic/resolve-blocks.js';
import type { NewsletterCampaignService } from '../newsletter-campaign.service.js';
import { loadBlockHistory } from './dedup-history.js';
import { materializeBody } from './materialize-body.js';
import { extractSentItems, finalizeRun } from './run-finalize.js';
import {
    cancelEmptyDraft,
    commitRun,
    readSentSnapshot,
    transitionRun
} from './schedule-run.repository.js';
import type { PlannedCampaign, ResolveRunInput, RunPlan } from './schedule-run.types.js';

/** Resolve shared items once, then materialize one draft per enabled locale with a body. */
export async function resolveRun({
    schedule,
    version,
    bodies,
    slotAt,
    now,
    history,
    port
}: ResolveRunInput): Promise<RunPlan> {
    const locales = version.enabledLocales.map((locale) =>
        NewsletterScheduleLocaleSchema.parse(locale)
    );
    const resolved = await resolveBlocks({
        blocks: version.blocks,
        phase: 'generate',
        now,
        history,
        locales,
        port
    });
    const warnings: string[] = [];
    const campaigns: PlannedCampaign[] = [];
    const suffix = ` · ${getLocalDateString({ instant: slotAt })}`;
    const title = `${[...schedule.name].slice(0, 120 - suffix.length).join('')}${suffix}`;
    for (const locale of locales) {
        const body = bodies.find((body) => body.locale === locale);
        if (!body) {
            warnings.push(`locale_without_body:${locale}`);
            continue;
        }
        if (resolved.decision === 'skip_run') continue;
        campaigns.push({
            locale,
            segmentKey: '',
            title,
            subject: body.subject,
            publicName: body.publicName,
            bodyJson: materializeBody({
                bodyJson: NewsletterDocumentSchema.parse(body.bodyJson),
                blocks: version.blocks
            }),
            itemsByBlock: resolved.blocks
        });
    }
    const statusReason =
        resolved.decision === 'skip_run'
            ? 'below_min'
            : campaigns.length === 0
              ? 'no_audience'
              : null;
    return {
        scheduleId: schedule.id,
        versionId: version.id,
        slotAt,
        createdBy: schedule.createdBy,
        contentType: version.contentType,
        decision: statusReason ? 'skip_run' : 'send',
        statusReason,
        report: resolved.report,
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
    const { runId, schedule, version, now, port } = input;
    let from: 'claimed' | 'generated' = 'claimed';
    let plan: RunPlan | undefined;
    let warnings: string[] = [];
    let draftIds: string[] = [];
    let history: ResolveRunInput['history'] = [];
    let first: ReturnType<typeof extractSentItems> | undefined;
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
        plan = await resolveRun({ ...input, history });
        warnings = [...plan.warnings];
        const committed = await commitRun({ plan, runId, now });
        if (committed.status !== 'generated') return { status: committed.status } as const;
        from = 'generated';
        draftIds = committed.drafts.map(({ id }) => id);
        const campaignService = input.createCampaignService({ port, now });
        const actor = createSystemActor({
            jobId: 'newsletter.schedule.tick',
            permissions: [PermissionEnum.NEWSLETTER_CAMPAIGN_SEND]
        });
        let previewSelection: NewsletterPreviewSelection | undefined;
        for (const { id, campaign } of committed.drafts) {
            const result = await campaignService.send(actor, {
                id,
                previewSelection:
                    previewSelection ??
                    campaign.itemsByBlock.map(({ blockKey, itemIds }) => ({
                        blockKey,
                        itemIds: [...itemIds]
                    })),
                history
            });
            if (result.error?.reason === 'QUEUE_HANDOFF_UNCONFIRMED') {
                // Reservations already committed; stale recovery owns the next attempt.
                return { status: 'queue_handoff_unconfirmed', locale: campaign.locale } as const;
            }
            if (result.error || !result.data) throw new Error('Schedule campaign dispatch failed');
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
            if (!first) {
                first = sent;
                previewSelection = sent.selection;
            } else if (JSON.stringify(sent.items) !== JSON.stringify(first.items)) {
                warnings.push(`sent_items_mismatch:${campaign.locale}`);
            }
        }
        return await finalizeRun({
            runId,
            scheduleId: schedule.id,
            now,
            slotAt: input.slotAt,
            items: first?.items,
            report: { ...(acknowledgedReport ?? plan.report), localeReports },
            warnings
        });
    } catch {
        if (from === 'generated' && plan) {
            return finalizeRun({
                runId,
                scheduleId: schedule.id,
                now,
                slotAt: input.slotAt,
                items: first?.items,
                report: { ...(acknowledgedReport ?? plan.report), localeReports },
                warnings,
                failure: { draftIds, firstQueuedCampaignId, history, blocks: version.blocks }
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
