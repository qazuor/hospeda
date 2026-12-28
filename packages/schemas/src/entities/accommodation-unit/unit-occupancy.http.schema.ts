/**
 * What the owner sends to block or free nights of several units at once (HOS-55).
 *
 * The range is half-open, like `AccommodationOccupancyRangeQuerySchema`: the check-out night is
 * not part of the stay.
 *
 * @module entities/accommodation-unit/unit-occupancy
 */
import { z } from 'zod';
import { AccommodationOccupancySchema } from '../accommodation-occupancy/accommodation-occupancy.schema.js';
import { OccupancyDateSchema } from '../accommodation-occupancy/accommodation-occupancy-date.schema.js';

/** How many units a request may name. */
export const MAX_OCCUPANCY_BATCH_UNITS = 300;

/** How many nights the range of a request may have. */
export const MAX_OCCUPANCY_BATCH_NIGHTS = 366;

/** How many rows a request may write: units by nights. */
export const MAX_OCCUPANCY_BATCH_ROWS = 20_000;

const DAY_MS = 86_400_000;

/**
 * Lists the nights of a stay, without the check-out one. Pure date arithmetic, in UTC: no time
 * zone moves a night.
 *
 * @param input.from - Check-in, `YYYY-MM-DD`
 * @param input.to - Check-out, `YYYY-MM-DD`
 * @returns The nights in order; none when `to` is not after `from`
 */
export function listOccupancyNights({
    from,
    to
}: {
    readonly from: string;
    readonly to: string;
}): string[] {
    const start = Date.parse(`${from}T00:00:00Z`);
    const count = Math.max(0, (Date.parse(`${to}T00:00:00Z`) - start) / DAY_MS);
    return Array.from({ length: count }, (_, index) =>
        new Date(start + index * DAY_MS).toISOString().slice(0, 10)
    );
}

/** Body of `POST /units/occupancy/batch`. */
export const UnitOccupancyBatchHttpBodySchema = z
    .object({
        unitIds: z
            .array(
                // Lower case, so the same unit written in two ways is still a repetition.
                z
                    .uuid({ message: 'zodError.accommodationUnitOccupancy.unitIds.invalid' })
                    .toLowerCase(),
                { message: 'zodError.accommodationUnitOccupancy.unitIds.invalid' }
            )
            .min(1, { message: 'zodError.accommodationUnitOccupancy.unitIds.min' })
            .max(MAX_OCCUPANCY_BATCH_UNITS, {
                message: 'zodError.accommodationUnitOccupancy.unitIds.max'
            })
            .refine((ids) => new Set(ids).size === ids.length, {
                message: 'zodError.accommodationUnitOccupancy.unitIds.repeated'
            }),
        from: OccupancyDateSchema,
        to: OccupancyDateSchema,
        action: z.enum(['block', 'free'], {
            message: 'zodError.accommodationUnitOccupancy.action.invalid'
        }),
        note: z
            .string({ message: 'zodError.accommodationOccupancy.note.required' })
            .max(500, { message: 'zodError.accommodationOccupancy.note.max' })
            .nullish()
    })
    .strict()
    .superRefine(({ unitIds, from, to }, ctx) => {
        const refuse = (message: string) => ctx.addIssue({ code: 'custom', path: ['to'], message });
        const nights = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
        if (nights <= 0) {
            refuse('zodError.accommodationUnitOccupancy.range.checkOutAfterCheckIn');
        } else if (nights > MAX_OCCUPANCY_BATCH_NIGHTS) {
            refuse('zodError.accommodationUnitOccupancy.range.tooLong');
        } else if (unitIds.length * nights > MAX_OCCUPANCY_BATCH_ROWS) {
            refuse('zodError.accommodationUnitOccupancy.range.tooManyRows');
        }
    });
export type UnitOccupancyBatchHttpBody = z.output<typeof UnitOccupancyBatchHttpBodySchema>;

/** Answer of `POST /units/occupancy/batch`: what those units have in the range afterwards. */
export const UnitOccupancyBatchResponseSchema = z.object({
    occupancy: z.array(AccommodationOccupancySchema)
});
