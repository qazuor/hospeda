import { z } from 'zod';

/** Argentine calendar month accepted by billing insight reads. */
export const InsightsMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const count = z.number().int().nonnegative();
const status = z.object({
    signups: count,
    reactivations: count,
    suspended: count,
    paused: count,
    cancelScheduled: count,
    cancelled: count,
    cancelledWhileStopped: count
});
const base = z.object({ month: InsightsMonthSchema, partial: z.boolean() });

/** Movement counts or an explicit reason for unavailable figures. */
export const InsightsMovementSchema = z.discriminatedUnion('complete', [
    base.extend({
        complete: z.literal(true),
        counts: z.object({
            principals: status.extend({
                planChanges: z.object({
                    upgrades: count,
                    downgrades: count,
                    cycleChanges: count,
                    migrations: count
                })
            }),
            addons: status
        })
    }),
    base.extend({
        complete: z.literal(false),
        counts: z.null(),
        reason: z.enum([
            'BEYOND_RETENTION',
            'BEFORE_LIVE_CAPTURE',
            'FAILED_FACTS',
            'PENDING_FACTS',
            'INVALID_EVENTS'
        ])
    })
]);
