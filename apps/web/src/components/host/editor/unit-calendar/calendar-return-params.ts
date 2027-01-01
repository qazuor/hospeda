/**
 * @file calendar-return-params.ts
 * @description What the address of the calendar of a complex or hotel asks for (HOS-55): the unit
 * of a failure email, and how the owner came back from giving Google the permission.
 */

import type { GoogleReturn } from '../calendar-panel-unit';

const GOOGLE_RETURNS: readonly string[] = [
    'connected',
    'choose-calendar',
    'duplicate',
    'error'
] satisfies readonly GoogleReturn[];

/** What the address asked for. */
export interface CalendarReturn {
    /** As it came: whether it is a unit of this listing is for the caller to check. */
    readonly unitId: string | null;
    readonly googleReturn: GoogleReturn | null;
    /** The unit was deleted while the owner was at Google. */
    readonly isUnitGone: boolean;
}

/** Reads the address. What it does not know is left out. */
export function readCalendarReturn(): CalendarReturn {
    const params = new URLSearchParams(window.location.search);
    const flag = params.get('calendarSync');
    return {
        unitId: params.get('unitId'),
        googleReturn: GOOGLE_RETURNS.includes(flag ?? '') ? (flag as GoogleReturn) : null,
        isUnitGone: flag === 'unit-gone'
    };
}

/** Takes it out of the address, so reloading the page does not repeat it. */
export function clearCalendarReturn(): void {
    const url = new URL(window.location.href);
    const names = ['unitId', 'calendarSync', 'accommodationId'];
    if (!names.some((name) => url.searchParams.has(name))) return;
    for (const name of names) url.searchParams.delete(name);
    if (url.hash === '#calendar-sync') url.hash = '';
    window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`
    );
}
