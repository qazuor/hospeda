import type { SelectNewsletterSchedule } from '@repo/db';
import { NewsletterScheduleTickModel } from '@repo/db';
import { serviceLogger } from '../../../utils/service-logger.js';
import { classifySlots } from './classify-slots.js';
import { enqueueScheduledDeliveries } from './enqueue-scheduled-deliveries.js';
import {
    readCurrentVersion,
    readRecurrence,
    readSchedule,
    readScheduleBodies,
    updateSchedule,
    writeSchedule
} from './newsletter-schedule.repository.js';
import { reconcileStaleRuns } from './reconcile-stale-runs.js';
import { nextSlotAt } from './recurrence.js';
import type { ExecuteRunInput } from './schedule-run.engine.js';
import { executeRun } from './schedule-run.engine.js';
import { claimRun, insertTerminalRun } from './schedule-run.repository.js';

/** Dependencies needed only when dispatching a claimed schedule. */
export type ScheduleTickDeps = Pick<
    ExecuteRunInput,
    'port' | 'createCampaignService' | 'weeklyCap'
> & {
    readonly deliveryService: Parameters<typeof enqueueScheduledDeliveries>[0]['deliveryService'];
};

type TickMode =
    | { readonly dryRun: true; readonly deps?: never }
    | {
          readonly dryRun?: false;
          readonly deps: ScheduleTickDeps;
      };

type TickInput = TickMode & {
    readonly now: Date;
    readonly tickRunId: string;
    readonly shouldStop?: () => boolean;
};

type Tx = Parameters<Parameters<typeof writeSchedule>[0]['write']>[0];

function timingPatch({
    schedule,
    now
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly now: Date;
}) {
    const next = nextSlotAt({ recurrence: readRecurrence({ schedule }), after: now });
    const reason =
        schedule.maxEditions !== null && schedule.editionsSent >= schedule.maxEditions
            ? 'max_editions'
            : schedule.endsAt && next > schedule.endsAt
              ? 'ends_at'
              : null;
    return reason
        ? {
              state: 'ended' as const,
              endedReason: reason,
              endedAt: now,
              nextSlotAt: null,
              nextActionAt: null,
              updatedAt: now
          }
        : { nextSlotAt: next, nextActionAt: next, updatedAt: now };
}

function isDue({
    schedule,
    now
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly now: Date;
}) {
    return (
        !schedule.deletedAt &&
        schedule.state !== 'ended' &&
        schedule.nextActionAt &&
        schedule.nextActionAt <= now
    );
}

function isInFlight({
    run
}: {
    readonly run: Awaited<ReturnType<NewsletterScheduleTickModel['findLatestRun']>>;
}) {
    return run?.status === 'claimed' || run?.status === 'generated';
}

async function eligibleSlots({
    schedule,
    now,
    blockedSlots,
    tx
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly now: Date;
    readonly blockedSlots: ReadonlySet<number>;
    readonly tx?: Tx;
}) {
    if (!isDue({ schedule, now })) return { status: 'not_due' } as const;
    const latest = await new NewsletterScheduleTickModel().findLatestRun({
        scheduleId: schedule.id,
        tx
    });
    const version = await readCurrentVersion({ schedule, tx });
    if (version.sendMode !== 'auto') throw new Error('Schedule is not automatic');
    if (latest && isInFlight({ run: latest }))
        return { status: 'owned', slotAt: latest.slotAt } as const;

    const slots =
        schedule.maxEditions !== null && schedule.editionsSent >= schedule.maxEditions
            ? []
            : classifySlots({
                  schedule,
                  version,
                  now,
                  lastRunSlotAt: latest?.slotAt ?? null
              });
    const deferred = slots.some((slot) => slot.status === 'work' && blockedSlots.has(+slot.slotAt));
    return {
        status: 'due',
        version,
        deferred,
        slots: deferred ? slots.filter(({ status }) => status !== 'work') : slots
    } as const;
}

async function prepare({
    scheduleId,
    now,
    tickRunId,
    blockedSlots,
    tx
}: {
    readonly scheduleId: string;
    readonly now: Date;
    readonly tickRunId: string;
    readonly blockedSlots: ReadonlySet<number>;
    readonly tx: Tx;
}) {
    const schedule = await readSchedule({ scheduleId, tx, lock: true, includeDeleted: true });
    const counts = { claimed: 0, missed: 0, skipped: 0 };
    const decision = await eligibleSlots({ schedule, now, blockedSlots, tx });
    if (decision.status !== 'due')
        return { counts, blockedSlot: decision.status === 'owned' ? decision.slotAt : undefined };
    const { slots, version, deferred } = decision;
    for (const slot of slots) {
        const values = {
            scheduleId,
            versionId: version.id,
            slotAt: slot.slotAt,
            isLate: slot.isLate,
            claimToken: tickRunId,
            claimedAt: now,
            tx
        };
        if (slot.status === 'work') {
            const row = await claimRun(values);
            if (!row) return { counts, blockedSlot: slot.slotAt };
            counts.claimed += 1;
            const bodies = await readScheduleBodies({ versionId: version.id, tx });
            return {
                counts,
                work: { runId: row.id, schedule, version, bodies, now, slotAt: slot.slotAt }
            };
        }
        const recorded = await insertTerminalRun({
            ...values,
            status: slot.status,
            reason: slot.reason,
            now
        });
        if (!recorded) continue;
        if (slot.status === 'missed') counts.missed += 1;
        else counts.skipped += 1;
        if (slot.reason === 'skip_next_run') {
            await updateSchedule({
                scheduleId,
                tx,
                patch: { skipNextRun: false, updatedAt: now }
            });
        }
    }
    if (!deferred) await updateSchedule({ scheduleId, tx, patch: timingPatch({ schedule, now }) });
    return { counts };
}

async function advance({
    previous,
    now
}: {
    readonly previous: SelectNewsletterSchedule;
    readonly now: Date;
}) {
    await writeSchedule({
        ctx: {},
        write: async (tx) => {
            const schedule = await readSchedule({
                scheduleId: previous.id,
                tx,
                lock: true,
                includeDeleted: true
            });
            if (
                !isDue({ schedule, now }) ||
                schedule.nextSlotAt?.getTime() !== previous.nextSlotAt?.getTime()
            )
                return;
            const latest = await new NewsletterScheduleTickModel().findLatestRun({
                scheduleId: schedule.id,
                tx
            });
            if (isInFlight({ run: latest })) return;
            await updateSchedule({
                scheduleId: schedule.id,
                tx,
                patch: timingPatch({ schedule, now })
            });
        }
    });
}

/** Classify due schedules or process them sequentially with a durable claim per slot. */
export async function executeTick(input: TickInput) {
    const { now, tickRunId, dryRun, shouldStop = () => false } = input;
    const counts = { processed: 0, claimed: 0, missed: 0, skipped: 0, failed: 0 };
    if (shouldStop()) return counts;
    if (!dryRun) {
        const recovery = await reconcileStaleRuns({
            now,
            shouldStop,
            enqueue: (work) =>
                enqueueScheduledDeliveries({
                    ...work,
                    deliveryService: input.deps.deliveryService
                }),
            logFailure: (data) => {
                serviceLogger.error(data, 'Newsletter schedule claim requires attention', {
                    capture: true
                });
            }
        });
        counts.failed += recovery.failed;
    }
    if (shouldStop()) return counts;
    const blockedSlots = new Set<number>();
    const model = new NewsletterScheduleTickModel();
    for (const schedule of await model.findDue({ now })) {
        if (shouldStop()) break;
        const scheduleId = schedule.id;
        counts.processed += 1;
        try {
            if (dryRun) {
                const decision = await eligibleSlots({ schedule, now, blockedSlots });
                if (decision.status === 'owned') blockedSlots.add(+decision.slotAt);
                if (decision.status !== 'due') continue;
                // `claimed` means would attempt; a competing claim can still win the insert.
                for (const slot of decision.slots) {
                    if (slot.status === 'work') counts.claimed += 1;
                    else if (slot.status === 'missed') counts.missed += 1;
                    else counts.skipped += 1;
                }
                continue;
            }
            const prepared = await writeSchedule({
                ctx: {},
                write: (tx) => prepare({ scheduleId, now, tickRunId, blockedSlots, tx })
            });
            counts.claimed += prepared.counts.claimed;
            counts.missed += prepared.counts.missed;
            counts.skipped += prepared.counts.skipped;
            // Don't dispatch another schedule for this slot ahead of its owner's reservations.
            if (prepared.blockedSlot) blockedSlots.add(prepared.blockedSlot.getTime());
            if (!prepared.work) continue;
            const result = await executeRun({ ...prepared.work, ...input.deps });
            if (result.status === 'queue_handoff_unconfirmed') {
                counts.failed += 1;
                blockedSlots.add(+prepared.work.slotAt);
                serviceLogger.error(
                    { scheduleId, tickRunId, runId: prepared.work.runId, locale: result.locale },
                    'Newsletter schedule queue handoff unconfirmed; awaiting stale recovery'
                );
                continue;
            }
            if (result.status === 'failed') {
                counts.failed += 1;
                serviceLogger.error(
                    { scheduleId, tickRunId, runId: prepared.work.runId },
                    'Newsletter schedule run failed'
                );
            } else if (result.status === 'skipped_empty') counts.skipped += 1;
            if (result.status !== 'lost') await advance({ previous: prepared.work.schedule, now });
        } catch {
            counts.failed += 1;
            serviceLogger.error(
                { scheduleId, tickRunId },
                'Newsletter schedule tick could not process schedule'
            );
        }
    }
    return counts;
}
