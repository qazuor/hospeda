/**
 * @file format-departure-date.ts
 * @description Public date label of an experience departure. Server-side use:
 * it reads the time zone from the departures API module.
 */

import { DEPARTURE_TIME_ZONE } from '@/lib/api/experience-departures';

/**
 * A departure with its weekday, in the experience's own time zone.
 *
 * @param params.startsAt - ISO instant of the departure.
 * @param params.locale - Page locale.
 * @returns For example «mar, 29 dic 2026, 17:00».
 */
export function formatDepartureDateTime({
    startsAt,
    locale
}: {
    readonly startsAt: string;
    readonly locale: string;
}): string {
    return new Intl.DateTimeFormat(locale, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: DEPARTURE_TIME_ZONE
    }).format(new Date(startsAt));
}
