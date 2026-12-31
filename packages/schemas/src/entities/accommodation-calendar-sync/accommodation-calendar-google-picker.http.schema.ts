import { z } from 'zod';
import { CalendarEventScopeEnumSchema } from '../../enums/calendar-event-scope.schema.js';
import { CalendarSyncResultSchema } from './accommodation-calendar-sync.http.schema.js';

/**
 * API schemas for choosing WHICH Google calendar an accommodation syncs
 * (HOS-3112). Before this, the connection always read the account's
 * `primary` calendar.
 *
 * - `GET /{id}/calendar-sync/google/calendars` lists the calendars of the
 *   connected Google account.
 * - `PUT /{id}/calendar-sync/google/calendar` selects one and re-syncs.
 */

/** One calendar of the connected Google account, as offered in the picker. */
export const GoogleCalendarOptionSchema = z.object({
    /** Google calendar id (usually an email-like string). */
    id: z.string().min(1),
    /** Display name (the host's own override when set, else Google's summary). */
    name: z.string(),
    /** Hex background colour Google assigned to the calendar, when provided. */
    color: z.string().nullable(),
    /** Whether this is the account's primary calendar. */
    primary: z.boolean()
});

/** TypeScript type for {@link GoogleCalendarOptionSchema}. */
export type GoogleCalendarOption = z.infer<typeof GoogleCalendarOptionSchema>;

/** Response for `GET /{id}/calendar-sync/google/calendars`. */
export const GoogleCalendarListResponseSchema = z.object({
    /** Every calendar of the account the host may read. */
    calendars: z.array(GoogleCalendarOptionSchema),
    /**
     * The calendar id currently synced, resolved to a real id (the stored
     * `primary` alias is mapped to the primary calendar's id). `null` when
     * the account has no calendar to preselect.
     */
    selectedCalendarId: z.string().nullable(),
    /**
     * `true` when a calendar is stored but the account no longer lists it
     * (HOS-4604), so the host has to choose one explicitly.
     */
    storedCalendarMissing: z.boolean()
});

/** TypeScript type for {@link GoogleCalendarListResponseSchema}. */
export type GoogleCalendarListResponse = z.infer<typeof GoogleCalendarListResponseSchema>;

/** Request body for `PUT /{id}/calendar-sync/google/calendar`. */
export const SelectGoogleCalendarBodySchema = z.object({
    /** The id of one of the calendars returned by the list endpoint. */
    calendarId: z
        .string({ message: 'zodError.accommodationCalendarSync.calendarId.required' })
        .min(1, { message: 'zodError.accommodationCalendarSync.calendarId.required' })
        .max(1024, { message: 'zodError.accommodationCalendarSync.calendarId.max' }),
    /** Which events block days (HOS-4604). Absent keeps the stored choice. */
    eventScope: CalendarEventScopeEnumSchema.optional()
});

/** TypeScript type for {@link SelectGoogleCalendarBodySchema}. */
export type SelectGoogleCalendarBody = z.infer<typeof SelectGoogleCalendarBodySchema>;

/** Response for `PUT /{id}/calendar-sync/google/calendar`. */
export const SelectGoogleCalendarResponseSchema = z.object({
    /** The calendar now being synced. */
    calendarId: z.string(),
    /** Display name of that calendar. */
    calendarName: z.string(),
    /** Result of the re-sync that ran right after the change. */
    sync: CalendarSyncResultSchema
});

/** TypeScript type for {@link SelectGoogleCalendarResponseSchema}. */
export type SelectGoogleCalendarResponse = z.infer<typeof SelectGoogleCalendarResponseSchema>;
