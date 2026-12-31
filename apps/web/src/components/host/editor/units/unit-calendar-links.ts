/**
 * @file unit-calendar-links.ts
 * @description The calendars a unit has connected, in the words of the owner (HOS-55). It tells
 * only what the API states: a Google connection without a chosen calendar is not a connected one.
 */

import { OccupancySourceEnum, type UnitCalendarSyncStatusListResponse } from '@repo/schemas';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { joinList } from '@/lib/units/unit-beds';
import { nameSource } from '../unit-calendar/unit-calendar-text';
import type { UnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor.units.calendar';

/** The connections of one unit, as `GET /units/calendar-sync/status` answers them. */
export type UnitConnections = UnitCalendarSyncStatusListResponse['units'][number]['connections'];

/** The connections that bring dates now. */
function listWorking(connections: UnitConnections): UnitConnections {
    return connections.filter(
        ({ connected, needsCalendarSelection }) => connected && !needsCalendarSelection
    );
}

/**
 * The portals a unit is connected with. A calendar without a known portal has no name to give.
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
    return listWorking(connections)
        .filter(({ provider }) => provider !== OccupancySourceEnum.OTHER)
        .map(({ provider }) => nameSource({ source: provider, t }));
}

/**
 * The lines about the calendars of a unit: "Conectada con Airbnb".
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
    const names = namePortals({ connections, t });
    const hasOther = listWorking(connections).length > names.length;
    const lines = [
        names.length > 0
            ? t(`${ROOT}.connected.${gender}`, undefined, {
                  sources: joinList({ items: names, locale })
              })
            : null,
        hasOther ? t(`${ROOT}.connectedOther.${gender}`) : null,
        connections.some(
            ({ connected, needsCalendarSelection }) => connected && needsCalendarSelection
        )
            ? t(`${ROOT}.choose`)
            : null
    ].filter((line) => line !== null);
    return lines.length > 0 ? lines : [t(`${ROOT}.none`)];
}
