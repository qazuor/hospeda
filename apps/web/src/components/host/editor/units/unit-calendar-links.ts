/**
 * @file unit-calendar-links.ts
 * @description The calendars a unit has connected, in the words of the owner (HOS-55). It tells
 * only what the API states: a Google connection without a chosen calendar is not a connected one, and
 * one whose last sync failed is told apart, because its dates may be old.
 */

import {
    CalendarSyncStatusEnum,
    OccupancySourceEnum,
    type UnitCalendarSyncStatusListResponse
} from '@repo/schemas';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { joinList } from '@/lib/units/unit-beds';
import { nameSource } from '../unit-calendar/unit-calendar-text';
import type { UnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor.units.calendar';

/** The connections of one unit, as `GET /units/calendar-sync/status` answers them. */
export type UnitConnections = UnitCalendarSyncStatusListResponse['units'][number]['connections'];

/** The connections with a calendar to read, whether the last read went well or not. */
function listActive(connections: UnitConnections): UnitConnections {
    return connections.filter(
        ({ connected, needsCalendarSelection }) => connected && !needsCalendarSelection
    );
}

/** Whether the last sync failed. One that was never made is `PENDING`. */
function hasFailed({ lastSyncStatus }: UnitConnections[number]): boolean {
    return lastSyncStatus === CalendarSyncStatusEnum.ERROR;
}

/**
 * The portals a unit is connected with. A calendar without a known portal has no name to give.
 * One whose last sync failed is still connected.
 *
 * @param input.connections - The connections of the unit
 */
export function namePortals({
    connections,
    t
}: {
    readonly connections: UnitConnections;
    readonly t: TranslationFn;
}): readonly string[] {
    return listActive(connections)
        .filter(({ provider }) => provider !== OccupancySourceEnum.OTHER)
        .map(({ provider }) => nameSource({ source: provider, t }));
}

/**
 * The lines about the calendars of a unit: "Conectada con Airbnb", and one for each whose last sync
 * failed.
 *
 * @param input.connections - The connections of the unit
 * @param input.gender - The gender of the word for the units
 */
export function describeConnections({
    connections,
    gender,
    locale,
    t
}: {
    readonly connections: UnitConnections;
    readonly gender: UnitWords['gender'];
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): readonly string[] {
    const active = listActive(connections);
    const working = active.filter((connection) => !hasFailed(connection));
    const names = namePortals({ connections: working, t });
    const hasOther = working.length > names.length;
    const failures = active
        .filter(hasFailed)
        .map(({ provider }) =>
            provider === OccupancySourceEnum.OTHER
                ? t(`${ROOT}.failedOther`)
                : t(`${ROOT}.failed`, undefined, { source: nameSource({ source: provider, t }) })
        );
    const lines = [
        names.length > 0
            ? t(`${ROOT}.connected.${gender}`, undefined, {
                  sources: joinList({ items: names, locale })
              })
            : null,
        hasOther ? t(`${ROOT}.connectedOther.${gender}`) : null,
        ...failures,
        connections.some(
            ({ connected, needsCalendarSelection }) => connected && needsCalendarSelection
        )
            ? t(`${ROOT}.choose`)
            : null
    ].filter((line) => line !== null);
    return lines.length > 0 ? lines : [t(`${ROOT}.none`)];
}
