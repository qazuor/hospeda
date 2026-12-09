import { NewsletterScheduleTickModel } from '@repo/db';
import { loadBlockHistory } from './dedup-history.js';
import type { enqueueScheduledDeliveries } from './enqueue-scheduled-deliveries.js';
import { readSchedule, updateSchedule, writeSchedule } from './newsletter-schedule.repository.js';
import { extractSentItems, sentEditionPatch } from './run-finalize.js';
import { transitionRun } from './schedule-run.repository.js';

type RecoveryOutcome =
    | { readonly status: 'lost' | 'sent' | 'failed' }
    | {
          readonly status: 'enqueue';
          readonly dispatches: readonly {
              readonly campaignId: string;
              readonly deliveryIds: readonly string[];
          }[];
      };

async function reconcile({
    candidate,
    now,
    model,
    allowEnqueue
}: {
    readonly candidate: Awaited<ReturnType<NewsletterScheduleTickModel['findStale']>>[number];
    readonly now: Date;
    readonly model: NewsletterScheduleTickModel;
    readonly allowEnqueue: boolean;
}): Promise<RecoveryOutcome> {
    const { run, blocks } = candidate;
    const from = run.status;
    if (from !== 'claimed' && from !== 'generated') return { status: 'lost' } as const;
    return writeSchedule({
        ctx: {},
        write: async (tx) => {
            // Same lock order as finalization: schedule, run, campaigns.
            const schedule = await readSchedule({
                scheduleId: run.scheduleId,
                tx,
                lock: true,
                includeDeleted: true
            });
            if (!(await model.lockRun({ id: run.id, from, tx })).owned)
                return { status: 'lost' } as const;
            const campaigns = await model.lockCampaigns({ runId: run.id, tx });
            const reservations = await model.findReservations({
                campaignIds: campaigns.map(({ id }) => id),
                tx
            });
            const byCampaign = new Map<string, typeof reservations>();
            for (const row of reservations) {
                const group = byCampaign.get(row.campaignId);
                if (group) group.push(row);
                else byCampaign.set(row.campaignId, [row]);
            }
            const dispatches = campaigns.map((campaign) => {
                const deliveries = byCampaign.get(campaign.id) ?? [];
                const complete =
                    deliveries.length > 0 && deliveries.length === campaign.totalRecipients;
                return {
                    campaign,
                    empty:
                        campaign.status === 'cancelled' &&
                        (campaign.totalRecipients ?? 0) === 0 &&
                        deliveries.length === 0,
                    confirmed:
                        complete &&
                        (campaign.enqueuedAt !== null ||
                            deliveries.every(({ status }) => status === 'delivered')),
                    // Never replay a partly processed or cancelled campaign without an acknowledgement.
                    deliveryIds:
                        complete &&
                        campaign.status === 'sending' &&
                        deliveries.every(
                            ({ status, retryCount }) => status === 'pending' && retryCount === 0
                        )
                            ? deliveries.map(({ id }) => id)
                            : []
                };
            });
            const unsubmitted = dispatches
                .filter(({ confirmed, deliveryIds }) => !confirmed && deliveryIds.length > 0)
                .map(({ campaign, deliveryIds }) => ({ campaignId: campaign.id, deliveryIds }));
            if (allowEnqueue && !schedule.deletedAt && unsubmitted.length) {
                return { status: 'enqueue', dispatches: unsubmitted } as const;
            }
            const first = dispatches.find(({ confirmed }) => confirmed)?.campaign;
            let items: ReturnType<typeof extractSentItems>['items'] | undefined;
            if (first && dispatches.every(({ confirmed, empty }) => confirmed || empty)) {
                const history = await loadBlockHistory({
                    scheduleId: run.scheduleId,
                    maxEditions: Math.max(
                        0,
                        ...blocks.map(({ excludeRecentEditions }) => excludeRecentEditions)
                    ),
                    beforeSlotAt: run.slotAt,
                    tx
                });
                // Prefer the first actual dispatch, matching the normal run engine's history policy.
                try {
                    items = extractSentItems({
                        snapshot: first.resolvedBodyJson,
                        runId: run.id,
                        blocks,
                        history
                    }).items;
                } catch {
                    // Invalid frozen data is not evidence of a successful edition.
                }
            }
            const status = items ? 'sent' : 'failed';
            const changed = await transitionRun({
                id: run.id,
                from,
                to: status,
                tx,
                patch: {
                    statusReason: items ? null : 'stale_claim',
                    sentAt: items ? now : null,
                    finishedAt: now,
                    updatedAt: now,
                    report: {
                        ...(typeof run.report === 'object' ? run.report : {}),
                        reconciled: status,
                        ...(items ? {} : { error: 'stale_claim' })
                    }
                }
            });
            if (!changed) return { status: 'lost' } as const;
            if (items) {
                await model.saveItems({ rows: items, tx });
                if (!schedule.deletedAt) {
                    await updateSchedule({
                        scheduleId: schedule.id,
                        tx,
                        patch: sentEditionPatch({ schedule, now, slotAt: run.slotAt })
                    });
                }
            } else {
                await model.cancelDrafts({ runId: run.id, now, tx });
            }
            return { status };
        }
    });
}

/** Recover expired claims from existing reservations and frozen content, without calling send. */
export async function reconcileStaleRuns({
    now,
    shouldStop,
    enqueue,
    logFailure
}: {
    readonly now: Date;
    readonly shouldStop: () => boolean;
    readonly enqueue: (
        input: Pick<
            Parameters<typeof enqueueScheduledDeliveries>[0],
            'campaignId' | 'deliveryIds' | 'now'
        >
    ) => Promise<void>;
    readonly logFailure: (input: {
        readonly runId: string;
        readonly scheduleId: string;
        readonly reason: string;
    }) => void;
}) {
    let failed = 0;
    const model = new NewsletterScheduleTickModel();
    const candidates = await model.findStale({ before: new Date(now.getTime() - 15 * 60_000) });
    for (const candidate of candidates) {
        if (shouldStop()) break;
        const { id: runId, scheduleId } = candidate.run;
        try {
            let outcome = await reconcile({ candidate, now, model, allowEnqueue: true });
            if (outcome.status === 'enqueue') {
                // No queue I/O while holding DB locks. Concurrent submissions use the same job IDs.
                for (const { campaignId, deliveryIds } of outcome.dispatches) {
                    if (shouldStop()) return { failed };
                    await enqueue({ campaignId, deliveryIds, now });
                }
                outcome = await reconcile({ candidate, now, model, allowEnqueue: false });
            }
            if (outcome.status !== 'failed') continue;
            failed += 1;
            logFailure({ runId, scheduleId, reason: 'stale_claim' });
        } catch {
            failed += 1;
            logFailure({ runId, scheduleId, reason: 'reconciliation_error' });
        }
    }
    return { failed };
}
