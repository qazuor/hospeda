import { NewsletterScheduleTickModel } from '@repo/db';
import type { NewsletterScheduleCalendarItem } from '@repo/schemas';
import { NewsletterScheduleCalendarQuerySchema } from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import type { ClassifiedSlot } from './classify-slots.js';
import { classifySlots, isPausedSlot } from './classify-slots.js';
import {
    readCurrentVersion,
    readRecurrence,
    readSchedule
} from './newsletter-schedule.repository.js';
import { computeSlots } from './recurrence.js';

/** Project upcoming local slots and their skip/end flags without modifying the schedule. */
export async function getCalendar({
    scheduleId,
    now,
    count
}: {
    readonly scheduleId: string;
    readonly now: Date;
    readonly count?: number;
}): Promise<NewsletterScheduleCalendarItem[]> {
    const query = NewsletterScheduleCalendarQuerySchema.parse({ count });
    const schedule = await readSchedule({ scheduleId });
    const recurrence = readRecurrence({ schedule });
    let due: ClassifiedSlot | undefined;
    let usedSkip = false;
    if (schedule.nextSlotAt && schedule.nextSlotAt <= now) {
        const latest = await new NewsletterScheduleTickModel().findLatestRun({ scheduleId });
        const version = await readCurrentVersion({ schedule });
        const lastRunSlotAt = latest?.slotAt ?? null;
        const classified = classifySlots({ schedule, version, now, lastRunSlotAt });
        due = classified.at(-1);
        usedSkip = classified.some(
            (slot) => slot.status === 'skipped_manual' && slot.reason === 'skip_next_run'
        );
    }
    const future = computeSlots({ recurrence, from: now, ...query });
    const slots = due ? [due.slotAt, ...future.slice(0, query.count - 1)] : future;
    const futureSkip = schedule.skipNextRun && !usedSkip;
    let remaining =
        schedule.maxEditions === null ? Infinity : schedule.maxEditions - schedule.editionsSent;
    return slots.map((slotAt, index) => {
        const skipped =
            due && index === 0
                ? due.status !== 'work'
                : (schedule.activatedAt !== null && isPausedSlot({ schedule, slotAt })) ||
                  (futureSkip && index === (due ? 1 : 0)) ||
                  (schedule.skipUntil !== null && slotAt < schedule.skipUntil);
        const afterEnd =
            schedule.state === 'ended' ||
            remaining <= 0 ||
            (schedule.endsAt !== null && slotAt > schedule.endsAt);
        if (!skipped && !afterEnd) remaining -= 1;
        return {
            slotAt,
            localDate: getLocalDateString({ instant: slotAt }),
            skipped,
            afterEnd,
            draftAt: null
        };
    });
}
