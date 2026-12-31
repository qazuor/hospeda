import { VerticalEnum } from '@repo/schemas';
import { addCalendarMonths } from '@repo/utils';
import { z } from 'zod';

/**
 * Reopen a courtesy pause one day before the next charge anchor. RP10 advances
 * provider dates that are already due on resume, while the hourly pause-end
 * cron can run up to an hour late; the lead prevents skipping one extra charge.
 */
export const COURTESY_RESUME_LEAD_MS = 24 * 60 * 60 * 1000;

const anchorInputSchema = z.strictObject({
    nextChargeAt: z.date().nullable(),
    now: z.date(),
    cycleMonths: z.number().int().positive()
});
const windowInputSchema = z.strictObject({ anchor: z.date(), months: z.number().int().positive() });

/** Resolve a usable next-charge anchor, advancing missed cycles beyond `now`. */
export function resolveCourtesyAnchor(input: {
    readonly nextChargeAt: Date | null;
    readonly now: Date;
    readonly cycleMonths: number;
}): Date {
    const { nextChargeAt, now, cycleMonths } = anchorInputSchema.parse(input);
    if (!nextChargeAt) return now;
    let anchor = nextChargeAt;
    while (anchor <= now) {
        anchor = addCalendarMonths({ from: anchor, months: cycleMonths, dayOverflow: 'clamp' });
    }
    return anchor;
}

/** Build a courtesy grant window whose end precedes the next unsuppressed charge. */
export function computeTemporaryCourtesyWindow(input: {
    readonly anchor: Date;
    readonly months: number;
}): { readonly startsAt: Date; readonly endsAt: Date } {
    const { anchor, months } = windowInputSchema.parse(input);
    return {
        startsAt: anchor,
        endsAt: new Date(
            addCalendarMonths({ from: anchor, months, dayOverflow: 'clamp' }).getTime() -
                COURTESY_RESUME_LEAD_MS
        )
    };
}

/**
 * From when the owner can change plans by themselves after their gift months: the next charge.
 * Between the end of the gift and that charge every change that opens a checkout is refused as too
 * close to it (`resolveSuccessorWindow`), with this same date as its `availableFrom`.
 *
 * @param input.expectedEndAt - The stored end of the courtesy pause.
 * @returns `null` without that end, and for whom never changes plans alone: a partner, whose plans
 *   are not self-service, and a manual payer.
 */
export function resolveCourtesyPlanChangeFrom(input: {
    readonly vertical: string | null;
    readonly paymentMethod: string | null;
    readonly expectedEndAt: Date | null;
}): Date | null {
    const { vertical, paymentMethod, expectedEndAt } = input;
    if (!expectedEndAt || vertical === VerticalEnum.PARTNER || paymentMethod !== 'CARD')
        return null;
    return new Date(expectedEndAt.getTime() + COURTESY_RESUME_LEAD_MS);
}
