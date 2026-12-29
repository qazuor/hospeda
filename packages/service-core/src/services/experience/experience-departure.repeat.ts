import { getLocalDateString } from '@repo/utils';

/** Cap of one weekly repetition, so an unlimited plan stays bounded. */
export const MAX_WEEKLY_COPIES = 52;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The start instants a weekly repetition would create. Argentina has no daylight
 * saving, so seven days later is the same wall-clock time there.
 *
 * @param input.from - Start of the departure being repeated.
 * @param input.until - Last day (`YYYY-MM-DD`, Argentina calendar), inclusive.
 * @param input.now - Copies that would start in the past are not proposed.
 * @param input.taken - Instants the experience already has a live departure at.
 * @returns The free instants in order, and how many were skipped as duplicates.
 */
export function weeklyCopies({
    from,
    until,
    now,
    taken
}: {
    readonly from: Date;
    readonly until: string;
    readonly now: Date;
    readonly taken: readonly Date[];
}): { readonly fresh: Date[]; readonly duplicates: number } {
    const used = new Set(taken.map((date) => date.getTime()));
    const fresh: Date[] = [];
    let duplicates = 0;
    // Weeks already in the past do not use up the cap.
    const first = Math.max(1, Math.floor((now.getTime() - from.getTime()) / WEEK_MS) + 1);
    for (let week = first; week < first + MAX_WEEKLY_COPIES; week += 1) {
        const startsAt = new Date(from.getTime() + week * WEEK_MS);
        if (getLocalDateString({ instant: startsAt }) > until) break;
        if (used.has(startsAt.getTime())) duplicates += 1;
        else fresh.push(startsAt);
    }
    return { fresh, duplicates };
}
