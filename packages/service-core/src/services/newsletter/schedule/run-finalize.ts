import type { InsertNewsletterScheduleRunItem, SelectNewsletterSchedule } from '@repo/db';
import {
    NewsletterScheduleTickModel,
    newsletterCampaigns,
    newsletterScheduleRuns,
    newsletterSchedules
} from '@repo/db';
import { EntityTypeEnum, ResolvedNewsletterContentSchema } from '@repo/schemas';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { ResolutionReport } from '../dynamic/resolution.types.js';
import { historySelection } from '../dynamic/resolve-blocks.js';
import { readSchedule, writeSchedule } from './newsletter-schedule.repository.js';
import { transitionRun } from './schedule-run.repository.js';
import type { PlannedCampaign, ResolveRunInput } from './schedule-run.types.js';

/** Map a sent snapshot to the preview selection and the actual visible history rows. */
export function extractSentItems({
    snapshot,
    runId,
    blocks,
    history
}: {
    readonly snapshot: unknown;
    readonly runId: string;
    readonly blocks: ResolveRunInput['version']['blocks'];
    readonly history: ResolveRunInput['history'];
}) {
    const resolved =
        snapshot == null && blocks.length === 0
            ? []
            : ResolvedNewsletterContentSchema.parse(snapshot).blocks;
    const items: InsertNewsletterScheduleRunItem[] = [];
    const selection = resolved.map(({ blockKey, itemIds }) => ({ blockKey, itemIds }));
    const byKey = new Map(blocks.map((block) => [block.blockKey, block]));
    for (const { blockKey, itemIds, hidden } of resolved) {
        const config = byKey.get(blockKey);
        if (!config) throw new Error('Dispatched snapshot does not match its version');
        // What’s New deduplicates from campaign snapshots. Catalog IDs are not
        // relational run-item entities.
        if (hidden || config.entityType === 'WHATS_NEW') continue;
        const entityType = EntityTypeEnum[config.entityType];
        const repeats = new Set(historySelection({ block: config, history }));
        for (const [position, entityId] of itemIds.entries()) {
            items.push({
                runId,
                blockKey,
                entityType,
                entityId,
                position,
                isRepeat: repeats.has(entityId)
            });
        }
    }
    // Localized bodies may arrange identical blocks in different order.
    items.sort(
        (a, b) =>
            (a.blockKey < b.blockKey ? -1 : a.blockKey > b.blockKey ? 1 : 0) ||
            a.position - b.position
    );
    return { items, selection };
}

/** Union actual handoffs by block and entity; positions remain contiguous within each block. */
export function mergeSentItems({
    groups
}: {
    readonly groups: readonly (readonly InsertNewsletterScheduleRunItem[])[];
}): InsertNewsletterScheduleRunItem[] {
    const blocks = new Map<string, Map<string, InsertNewsletterScheduleRunItem>>();
    for (const group of groups)
        for (const item of group) {
            const block =
                blocks.get(item.blockKey) ?? new Map<string, InsertNewsletterScheduleRunItem>();
            if (!block.has(item.entityId))
                block.set(item.entityId, { ...item, position: block.size });
            blocks.set(item.blockKey, block);
        }
    return [...blocks.values()].flatMap((block) => [...block.values()]);
}

/** Apply edition limits to the current locked schedule, preserving an existing end reason. */
export function sentEditionPatch({
    schedule,
    now,
    slotAt
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly now: Date;
    readonly slotAt: Date;
}) {
    const editionsSent = schedule.editionsSent + 1;
    const reason =
        schedule.maxEditions !== null && editionsSent >= schedule.maxEditions
            ? 'max_editions'
            : schedule.endsAt && slotAt >= schedule.endsAt
              ? 'ends_at'
              : null;
    return reason && schedule.state !== 'ended'
        ? {
              editionsSent,
              state: 'ended' as const,
              endedReason: reason,
              endedAt: now,
              nextSlotAt: null,
              nextActionAt: null,
              updatedAt: now
          }
        : { editionsSent, updatedAt: now };
}

type RunTransition = Parameters<typeof transitionRun>[0];

/** Save handoff history with the terminal compare-and-set, independently of the run outcome. */
export async function transitionRunWithHistory({
    tx,
    patch,
    now,
    acknowledged,
    items,
    ...transition
}: Omit<RunTransition, 'tx' | 'patch'> & {
    readonly tx: NonNullable<RunTransition['tx']>;
    readonly patch: Omit<RunTransition['patch'], 'sentAt'>;
    readonly now: Date;
    readonly acknowledged: boolean;
    readonly items: readonly InsertNewsletterScheduleRunItem[] | undefined;
}) {
    const changed = await transitionRun({
        ...transition,
        tx,
        patch: { ...patch, sentAt: items !== undefined || acknowledged ? now : null }
    });
    if (changed && items?.length)
        await new NewsletterScheduleTickModel().saveItems({ rows: items, tx });
    return { changed };
}

/** Publish final status, actual items and edition count in one compare-and-set transaction. */
export async function finalizeRun({
    runId,
    scheduleId,
    now,
    slotAt,
    items: sentItems,
    report,
    warnings,
    failure
}: {
    readonly runId: string;
    readonly scheduleId: string;
    readonly now: Date;
    readonly slotAt: Date;
    readonly items: readonly InsertNewsletterScheduleRunItem[] | undefined;
    readonly report: ResolutionReport & {
        readonly localeReports: Partial<Record<PlannedCampaign['locale'], ResolutionReport>>;
    };
    readonly warnings: readonly string[];
    readonly failure?: Pick<ResolveRunInput, 'history'> & {
        readonly blocks: ResolveRunInput['version']['blocks'];
        readonly draftIds: readonly string[];
        readonly firstQueuedCampaignId?: string;
        readonly segmented?: boolean;
    };
}) {
    return writeSchedule({
        ctx: {},
        write: async (tx) => {
            // Acquire the schedule lock first, matching the order used by schedule mutations.
            const schedule =
                sentItems !== undefined || failure
                    ? await readSchedule({ scheduleId, tx, lock: true })
                    : undefined;
            let items = sentItems;
            const finalWarnings = [...warnings];
            if (failure) {
                const [owned] = await tx
                    .select({ id: newsletterScheduleRuns.id })
                    .from(newsletterScheduleRuns)
                    .where(
                        and(
                            eq(newsletterScheduleRuns.id, runId),
                            eq(newsletterScheduleRuns.status, 'generated')
                        )
                    )
                    .for('update');
                if (!owned) return { status: 'lost' as const };
                if (failure.draftIds.length) {
                    const campaign = newsletterCampaigns;
                    const planned = and(
                        eq(campaign.runId, runId),
                        inArray(campaign.id, [...failure.draftIds])
                    );
                    await tx
                        .update(campaign)
                        .set({ status: 'cancelled', updatedAt: now })
                        .where(
                            and(planned, eq(campaign.status, 'draft'), isNull(campaign.deletedAt))
                        )
                        .returning({ id: campaign.id });
                    if (!items && failure.firstQueuedCampaignId) {
                        const [queued] = await tx
                            .select({ snapshot: campaign.resolvedBodyJson })
                            .from(campaign)
                            .where(and(planned, eq(campaign.id, failure.firstQueuedCampaignId)));
                        try {
                            if (!queued) throw new Error('Missing confirmed campaign');
                            items = extractSentItems({
                                snapshot: queued.snapshot,
                                runId,
                                blocks: failure.blocks,
                                history: failure.history
                            }).items;
                        } catch {
                            finalWarnings.push('dispatched_snapshot_unavailable');
                        }
                    }
                }
            }
            const sent = items !== undefined;
            const acknowledged = failure?.firstQueuedCampaignId !== undefined;
            const status = failure ? 'failed' : sent ? 'sent' : 'skipped_empty';
            const { changed } = await transitionRunWithHistory({
                id: runId,
                from: 'generated',
                to: status,
                tx,
                now,
                acknowledged,
                items,
                patch: {
                    statusReason: sent || failure ? null : 'no_audience',
                    finishedAt: now,
                    updatedAt: now,
                    report: failure
                        ? { ...report, error: 'Newsletter schedule run failed' }
                        : report,
                    warnings: finalWarnings
                }
            });
            if (!changed) return { status: 'lost' as const };
            if ((status === 'sent' || (failure?.segmented && acknowledged)) && schedule) {
                await tx
                    .update(newsletterSchedules)
                    .set(sentEditionPatch({ schedule, now, slotAt }))
                    .where(
                        and(
                            eq(newsletterSchedules.id, scheduleId),
                            isNull(newsletterSchedules.deletedAt)
                        )
                    );
            }
            return { status } as const;
        }
    });
}
