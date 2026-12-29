import { z } from 'zod';

/** Days of each month in a leap year, so that 29/02 is a declarable season bound. */
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/**
 * One bound of the yearly season an experience operates in, as `MM-DD`
 * (HOS-1040). A season may cross the year, e.g. `12-01` to `03-31`.
 */
export const ExperienceSeasonDaySchema = z
    .string()
    .regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, {
        message: 'zodError.experience.season.format'
    })
    .refine(
        (value) => {
            const [month, day] = value.split('-').map(Number) as [number, number];
            return day <= (DAYS_IN_MONTH[month - 1] ?? 0);
        },
        { message: 'zodError.experience.season.day' }
    );
