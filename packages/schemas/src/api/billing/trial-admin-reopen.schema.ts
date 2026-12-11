import { z } from 'zod';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';

/** Input sanity bound for the days of a reopen (HOS-2966 OD-2). Not a business ceiling. */
export const ADMIN_REOPEN_TRIAL_MAX_DAYS = 365;

/**
 * Administrative action 11 through T9 (HOS-2966): reopen another person's
 * expired trial with `days` more days counted from now.
 */
export const AdminReopenTrialRequestSchema = z.strictObject({
    userId: z.uuid(),
    vertical: VerticalEnumSchema,
    days: z.int().min(1).max(ADMIN_REOPEN_TRIAL_MAX_DAYS),
    reason: z.string().trim().min(1).max(1000)
});

/** Validated request for the administrative T9 reopen. */
export type AdminReopenTrialRequest = z.infer<typeof AdminReopenTrialRequestSchema>;

/**
 * Result of a successful administrative T9 reopen. `totalDays` is the rounded
 * length from `started_at` to the new `ends_at`: the new end is `now + days`,
 * which is not aligned to whole days from the start (HOS-2965 shape).
 */
export const AdminReopenTrialResponseSchema = z.strictObject({
    previousEndsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    totalDays: z.int().positive()
});

/** Response showing the previous end, the new end, and the rounded total days. */
export type AdminReopenTrialResponse = z.infer<typeof AdminReopenTrialResponseSchema>;
