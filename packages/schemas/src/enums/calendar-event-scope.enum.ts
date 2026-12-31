/**
 * Which events of a connected Google calendar block days (HOS-4604), stored per
 * connection on `accommodation_calendar_sync.event_scope`.
 *
 * - ALL: every event, including the ones marked «Available» (default).
 * - BUSY_ONLY: only the events marked «Busy».
 *
 * Google-synthesised entries such as birthdays never block days in either mode.
 */
export enum CalendarEventScopeEnum {
    ALL = 'ALL',
    BUSY_ONLY = 'BUSY_ONLY'
}
