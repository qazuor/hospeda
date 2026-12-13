import type { NewsletterScheduleRecurrence } from '@repo/schemas';
import { getLocalDateString, getUtcInstantForLocalMidnight, MARKET_TIMEZONE } from '@repo/utils';

/** Minimum interval used to bound catch-up windows. */
export function intervalHours(recurrence: NewsletterScheduleRecurrence): number {
    return { daily: 24, weekly: 168, monthly: 672 }[recurrence.frequency];
}

function* futureSlots({
    recurrence,
    after
}: {
    readonly recurrence: NewsletterScheduleRecurrence;
    readonly after: Date;
}): Generator<Date> {
    const timeZone = MARKET_TIMEZONE;
    // The UTC cursor represents a calendar date, not the actual slot instant.
    const day = new Date(`${getLocalDateString({ instant: after, timeZone })}T00:00:00Z`);
    if (recurrence.frequency === 'weekly') {
        day.setUTCDate(day.getUTCDate() + ((recurrence.weekday - day.getUTCDay() + 7) % 7));
    } else if (recurrence.frequency === 'monthly') {
        day.setUTCDate(recurrence.dayOfMonth);
    }
    for (;;) {
        const midnight = getUtcInstantForLocalMidnight({
            date: day.toISOString().slice(0, 10),
            timeZone
        });
        const slot = new Date(midnight.getTime() + recurrence.timeOfDayMinutes * 60_000);
        if (slot > after) yield slot;
        if (recurrence.frequency === 'monthly') day.setUTCMonth(day.getUTCMonth() + 1);
        else day.setUTCDate(day.getUTCDate() + (recurrence.frequency === 'weekly' ? 7 : 1));
    }
}

/** First slot strictly after the supplied instant. */
export function nextSlotAt(input: {
    readonly recurrence: NewsletterScheduleRecurrence;
    readonly after: Date;
}): Date {
    const slot = futureSlots(input).next();
    if (slot.done) throw new Error('Recurrence did not produce a slot');
    return slot.value;
}

/** Return the next count slots strictly after from. */
export function computeSlots({
    recurrence,
    from,
    count
}: {
    readonly recurrence: NewsletterScheduleRecurrence;
    readonly from: Date;
    readonly count: number;
}): Date[] {
    const slots = futureSlots({ recurrence, after: from });
    return Array.from({ length: count }, () => {
        const slot = slots.next();
        if (slot.done) throw new Error('Recurrence did not produce a slot');
        return slot.value;
    });
}

/** Return all slots in (afterExclusive, untilInclusive]. */
export function slotsBetween({
    recurrence,
    afterExclusive,
    untilInclusive
}: {
    readonly recurrence: NewsletterScheduleRecurrence;
    readonly afterExclusive: Date;
    readonly untilInclusive: Date;
}): Date[] {
    const slots: Date[] = [];
    for (const slot of futureSlots({ recurrence, after: afterExclusive })) {
        if (slot > untilInclusive) break;
        slots.push(slot);
    }
    return slots;
}
