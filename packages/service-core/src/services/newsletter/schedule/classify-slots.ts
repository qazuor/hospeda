import type { SelectNewsletterSchedule, SelectNewsletterScheduleVersion } from '@repo/db';
import { readRecurrence } from './newsletter-schedule.repository.js';
import { slotsBetween } from './recurrence.js';

/** Outcome of classifying a due slot, before acquiring any write ownership. */
export type ClassifiedSlot = { readonly slotAt: Date; readonly isLate: boolean } & (
    | { readonly status: 'work' }
    | { readonly status: 'missed'; readonly reason: 'outside_catch_up' }
    | { readonly status: 'skipped_paused'; readonly reason: 'paused' }
    | { readonly status: 'skipped_manual'; readonly reason: 'skip_next_run' | 'skip_until' }
);

/** Find unprocessed due slots; only the newest can consume the one-shot skip. */
export function dueSlots({
    schedule,
    now,
    lastRunSlotAt
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly now: Date;
    readonly lastRunSlotAt: Date | null;
}): Date[] {
    if (!schedule.nextSlotAt || schedule.state === 'ended') return [];
    return slotsBetween({
        recurrence: readRecurrence({ schedule }),
        afterExclusive: new Date(
            Math.max(schedule.nextSlotAt.getTime() - 1, lastRunSlotAt?.getTime() ?? -Infinity)
        ),
        untilInclusive: schedule.endsAt && schedule.endsAt < now ? schedule.endsAt : now
    });
}

/** Classify due slots in priority order. The stored cursor is the floor after activation or edits. */
export function classifySlots({
    schedule,
    version,
    now,
    lastRunSlotAt
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly version: Pick<SelectNewsletterScheduleVersion, 'catchUpWindowHours'>;
    readonly now: Date;
    readonly lastRunSlotAt: Date | null;
}): ClassifiedSlot[] {
    const slots = dueSlots({ schedule, now, lastRunSlotAt });
    return slots.map((slotAt, index) => {
        const age = now.getTime() - slotAt.getTime();
        const slot = { slotAt, isLate: age > 0 };
        const missed = { ...slot, status: 'missed', reason: 'outside_catch_up' } as const;
        if (index < slots.length - 1) return missed;
        if (schedule.state === 'paused')
            return { ...slot, status: 'skipped_paused', reason: 'paused' };
        if (schedule.skipNextRun)
            return { ...slot, status: 'skipped_manual', reason: 'skip_next_run' };
        if (schedule.skipUntil && slotAt < schedule.skipUntil)
            return { ...slot, status: 'skipped_manual', reason: 'skip_until' };
        if (age > version.catchUpWindowHours * 3_600_000) return missed;
        return { ...slot, status: 'work' };
    });
}
