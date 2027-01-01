/**
 * @file calendar-panel-unit.ts
 * @description What the calendar panels need to know when they work on one unit of a complex or
 * hotel instead of on a whole listing (HOS-55).
 */

import type { ApiError } from '@/lib/api/types';
import type { TranslationFn } from '@/lib/i18n';

const ROOT = 'accommodation-units.editor.calendar.connections';

/** How the owner came back from giving Google the permission, when it was about a unit. */
export type GoogleReturn = 'connected' | 'choose-calendar' | 'duplicate' | 'error';

/** The unit a calendar panel works on. Without one, the panel works on the listing. */
export interface CalendarPanelUnit {
    readonly id: string;
    readonly name: string;
    /** The name of its listing, to tell a unit of this one from a unit of another. */
    readonly listingName?: string;
    /** The plan lacks the calendars: what is connected can only be disconnected. */
    readonly isLocked?: boolean;
    /** The owner has just come back from Google. */
    readonly googleReturn?: GoogleReturn;
}

const readText = (value: unknown): string | null =>
    typeof value === 'string' && value !== '' ? value : null;

/**
 * Explains a 409 `CALENDAR_ALREADY_CONNECTED` by naming where the calendar is: "Ese calendario ya
 * está conectado en «Coral»", with the listing when it is another one. When it is this same unit,
 * which reads it another way, it says to disconnect that first.
 *
 * @param input.error - What the API answered
 * @param input.unit - The unit being connected
 * @param input.isGoogle - The one being connected is Google, so the other one is a link
 * @returns The sentence, or `null` when it is another error or the API named nothing
 */
export function describeCalendarClash({
    error,
    unit,
    isGoogle,
    t
}: {
    readonly error: ApiError;
    readonly unit: CalendarPanelUnit;
    readonly isGoogle: boolean;
    readonly t: TranslationFn;
}): string | null {
    if ((error.reason ?? error.code) !== 'CALENDAR_ALREADY_CONNECTED') return null;
    const details = (error.details ?? {}) as Record<string, unknown>;
    const name = readText(details.unitName);
    const listing = readText(details.listingName);
    const isHere = listing === null || listing === unit.listingName;
    if (name === null) return listing && t(`${ROOT}.taken.one`, undefined, { name: listing });
    if (!isHere) return t(`${ROOT}.taken.other`, undefined, { name, listing });
    return name === unit.name
        ? t(`${ROOT}.taken.${isGoogle ? 'hereByLink' : 'here'}`)
        : t(`${ROOT}.taken.one`, undefined, { name });
}
