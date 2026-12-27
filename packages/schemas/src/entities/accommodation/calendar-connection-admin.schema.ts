import { z } from 'zod';
import { createBooleanQueryParam } from '../../common/boolean-params.js';
import { CalendarSyncStatusEnumSchema } from '../../enums/calendar-sync-status.schema.js';
import { OccupancySourceEnumSchema } from '../../enums/occupancy-source.schema.js';

/**
 * One calendar connection as the admin panel lists it (HOS-3809).
 *
 * The table behind it holds encrypted tokens, their vectors and tags, and the iCal address,
 * which is a secret: whoever has it reads the calendar. None of them belongs here.
 */
export const CalendarConnectionAdminSchema = z.object({
    id: z.string().uuid(),
    accommodationId: z.string().uuid(),
    accommodationName: z.string(),
    accommodationSlug: z.string(),
    ownerId: z.string().uuid(),
    provider: OccupancySourceEnumSchema,
    status: CalendarSyncStatusEnumSchema,
    isActive: z.boolean(),
    lastSyncAt: z.date().nullable(),
    lastErrorMessage: z.string().nullable().describe('Why the last run failed, without addresses')
});

/** One calendar connection as the admin panel lists it. */
export type CalendarConnectionAdmin = z.infer<typeof CalendarConnectionAdminSchema>;

/** Filters of `GET /api/v1/admin/accommodation-calendars`; the route adds `page` and `pageSize`. */
export const CalendarConnectionAdminFilterSchema = z.object({
    status: CalendarSyncStatusEnumSchema.optional(),
    provider: OccupancySourceEnumSchema.optional(),
    accommodationId: z.string().uuid().optional(),
    isActive: createBooleanQueryParam('Filter by active connections')
});

/** Filters of the admin calendar connection list. */
export type CalendarConnectionAdminFilter = z.infer<typeof CalendarConnectionAdminFilterSchema>;
