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

/**
 * Classifies the stored reason of a failed sync. The API keeps it as English text written for
 * developers, so the panel names the cause instead of printing it.
 */
export function calendarReason({ message }: { readonly message: string }): {
    readonly key: `admin-pages.calendarConnections.reasons.${
        | 'reconnect'
        | 'httpStatus'
        | 'notCalendar'
        | 'unreachable'
        | 'tooLarge'
        | 'revocation'
        | 'other'}`;
    readonly status?: string;
} {
    const base = 'admin-pages.calendarConnections.reasons';
    if (message.includes('REVOCATION_FAILED')) return { key: `${base}.revocation` };
    if (/reconnect|connect the calendar|refresh token|invalid_grant/i.test(message))
        return { key: `${base}.reconnect` };
    const status = /(?:HTTP|status) (\d{3})/i.exec(message)?.[1];
    if (status === '401' || status === '403') return { key: `${base}.reconnect` };
    if (status) return { key: `${base}.httpStatus`, status };
    if (/valid iCalendar|parse/i.test(message)) return { key: `${base}.notCalendar` };
    if (/maximum allowed size/i.test(message)) return { key: `${base}.tooLarge` };
    if (/timed out|timeout|DNS|fetch failed|ENOTFOUND|ECONN|not allowed|redirect/i.test(message))
        return { key: `${base}.unreachable` };
    return { key: `${base}.other` };
}
