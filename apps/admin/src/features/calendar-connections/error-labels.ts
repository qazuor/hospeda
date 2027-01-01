import {
    type AdminCalendarRetryResult,
    CalendarSyncStatusEnum,
    OccupancySourceEnum
} from '@repo/schemas';

/** Labels for all stored sync states. */
export const calendarStatusKeys = {
    [CalendarSyncStatusEnum.ERROR]: 'admin-pages.calendarConnections.status.error',
    [CalendarSyncStatusEnum.OK]: 'admin-pages.calendarConnections.status.ok',
    [CalendarSyncStatusEnum.PENDING]: 'admin-pages.calendarConnections.status.pending'
} as const;

/** Labels for every provider code admitted by the list contract. */
export const calendarProviderKeys = {
    [OccupancySourceEnum.MANUAL]: 'admin-pages.calendarConnections.providers.manual',
    [OccupancySourceEnum.GOOGLE_CALENDAR]: 'admin-pages.calendarConnections.providers.google',
    [OccupancySourceEnum.AIRBNB]: 'admin-pages.calendarConnections.providers.airbnb',
    [OccupancySourceEnum.BOOKING]: 'admin-pages.calendarConnections.providers.booking',
    [OccupancySourceEnum.OTHER]: 'admin-pages.calendarConnections.providers.other'
} as const;

type RetryKind = Extract<AdminCalendarRetryResult, { status: 'error' }>['kind'];

/** Operator-facing copy for each retry failure kind. */
export const calendarRetryErrorKeys = {
    terminal: 'admin-pages.calendarConnections.retry.terminal',
    transient: 'admin-pages.calendarConnections.retry.transient',
    api: 'admin-pages.calendarConnections.retry.api',
    unknown: 'admin-pages.calendarConnections.retry.unknown',
    fetch_error: 'admin-pages.calendarConnections.retry.fetchError',
    parse_error: 'admin-pages.calendarConnections.retry.parseError',
    empty: 'admin-pages.calendarConnections.retry.empty'
} as const satisfies Record<RetryKind, string>;
