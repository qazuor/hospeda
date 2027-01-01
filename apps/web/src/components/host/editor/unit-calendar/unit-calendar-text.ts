/**
 * @file unit-calendar-text.ts
 * @description What the calendar of a complex or hotel and its dialogs say in the same words
 * (HOS-55): origins, dates, how taken a day is and which units were already taken.
 *
 * A dorm is sold by the bed, so it is never taken or free: it is full or it has room.
 */

import { OccupancySourceEnum, type OwnerUnit } from '@repo/schemas';
import type { ApiError } from '@/lib/api/types';
import { nextDayKey } from '@/lib/calendar/occupancy-bar-layout';
import { type DateKey, parseDateKey } from '@/lib/calendar/occupancy-calendar-grid';
import { resolveUnitDayUse, type UnitOccupancy } from '@/lib/calendar/unit-occupancy-bars';
import { formatDate } from '@/lib/format-utils';
import {
    type SupportedLocale,
    type TranslationFn,
    type Translations,
    toRegionalLocaleTag
} from '@/lib/i18n';
import { sourceFallbackLabel, sourceKeySuffix } from '../CalendarDayCell.client';
import type { UnitWords } from '../units/unit-words';

const ROOT = 'accommodation-units.editor.calendar';
const COMMON_ROOT = 'host.properties.editor.calendar';

/** The units the calendar shows, and what its texts need to know about them. */
export interface CalendarUnits {
    readonly units: readonly OwnerUnit[];
    /** The units that must all be taken for a day to be full. */
    readonly rentableIds: readonly string[];
    /** The dorms: the units sold by the bed. */
    readonly dormIds: ReadonlySet<string>;
    readonly words: UnitWords;
}

/** Names where an occupancy comes from. */
export function nameSource({
    source,
    t
}: {
    readonly source: OccupancySourceEnum;
    readonly t: TranslationFn;
}): string {
    return source === OccupancySourceEnum.MANUAL
        ? t(`${ROOT}.manual`)
        : t(`${COMMON_ROOT}.source.${sourceKeySuffix(source)}`, sourceFallbackLabel(source));
}

/**
 * Finds what is left of a stay after reading the calendar again: the same unit, origin and event,
 * or note, over some of the same nights.
 *
 * @returns `null` when none of those nights is taken by it any more
 */
export function findSameStay({
    stay,
    occupancies
}: {
    readonly stay: UnitOccupancy;
    readonly occupancies: readonly UnitOccupancy[];
}): UnitOccupancy | null {
    return (
        occupancies.find(
            (one) =>
                one.unitId === stay.unitId &&
                one.source === stay.source &&
                one.externalEventId === stay.externalEventId &&
                (stay.externalEventId !== null || (one.note ?? '') === (stay.note ?? '')) &&
                one.startKey < stay.checkOutKey &&
                stay.startKey < one.checkOutKey
        ) ?? null
    );
}

/** Whether two days are of different years. */
export function changesYear({
    from,
    to
}: {
    readonly from: DateKey;
    readonly to: DateKey;
}): boolean {
    return from.slice(0, 4) !== to.slice(0, 4);
}

/** "10 de enero", or "10 de enero de 2026". */
export function formatDayKey({
    dateKey,
    locale,
    withYear = false
}: {
    readonly dateKey: DateKey;
    readonly locale: SupportedLocale;
    readonly withYear?: boolean;
}): string {
    return formatDate({
        date: parseDateKey({ dateKey }),
        locale,
        options: { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }
    });
}

/**
 * "del 10 de enero al 12 de enero", or "del 10 al 12" when the month is already on screen. It says
 * the year only when they leave in another one.
 *
 * @param input.from - The day they arrive
 * @param input.to - The day they leave
 * @param input.isMonthKnown - Leaves the month out. English keeps it: "from 10 to 12" are hours
 */
export function formatStayDates({
    from,
    to,
    locale,
    t,
    isMonthKnown = false
}: {
    readonly from: DateKey;
    readonly to: DateKey;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
    readonly isMonthKnown?: boolean;
}): string {
    const format = (dateKey: DateKey): string =>
        isMonthKnown && locale !== 'en'
            ? String(parseDateKey({ dateKey }).getDate())
            : formatDayKey({ dateKey, locale, withYear: changesYear({ from, to }) });
    return t(`${ROOT}.block.dates`, undefined, { from: format(from), to: format(to) });
}

/**
 * Tells how taken a day is: "11 ocupadas, 1 libre", with the dorms apart, and "Completo".
 *
 * @param input.occupancies - What takes a unit that night
 * @param input.calendar - The units on screen
 * @param input.translations - Translations of the page
 */
export function describeDayUse({
    occupancies,
    calendar: { units, rentableIds, dormIds, words },
    translations: { t, tPlural }
}: {
    readonly occupancies: readonly UnitOccupancy[];
    readonly calendar: CalendarUnits;
    readonly translations: Translations;
}): string {
    const countOf = (isDorm: boolean) =>
        resolveUnitDayUse({
            occupancies: occupancies.filter(({ unitId }) => dormIds.has(unitId) === isDorm),
            rentableIds: rentableIds.filter((id) => dormIds.has(id) === isDorm)
        });
    const whole = countOf(false);
    const dorms = countOf(true);
    const hasDorms = units.some(({ id }) => dormIds.has(id));
    const hasWhole = units.some(({ id }) => !dormIds.has(id));
    return [
        ...(hasWhole
            ? [
                  tPlural(`${ROOT}.busy.${words.gender}`, whole.busyCount),
                  tPlural(`${ROOT}.free`, whole.freeCount)
              ]
            : []),
        ...(hasDorms
            ? [
                  t(`${ROOT}.dorm.fullCount`, undefined, { count: dorms.busyCount }),
                  t(`${ROOT}.dorm.freeCount`, undefined, { count: dorms.freeCount })
              ]
            : []),
        ...(resolveUnitDayUse({ occupancies, rentableIds }).isFull ? [t(`${ROOT}.full`)] : [])
    ].join(', ');
}

/** A unit of `details.units` in a 409 `UNIT_DATES_TAKEN`: its taken nights, in order. */
interface TakenUnit {
    readonly unitId: string;
    readonly name: string;
    readonly dates: readonly DateKey[];
}

function isTakenUnit(value: unknown): value is TakenUnit {
    if (!value || typeof value !== 'object') return false;
    const { unitId, name, dates } = value as Record<string, unknown>;
    return (
        typeof unitId === 'string' &&
        typeof name === 'string' &&
        Array.isArray(dates) &&
        dates.length > 0 &&
        dates.every((date) => typeof date === 'string')
    );
}

/** Joins nights in a row into stays that end the day after the last one. */
function joinNights(
    nights: readonly DateKey[]
): readonly { readonly from: DateKey; readonly to: DateKey }[] {
    const stays: { from: DateKey; to: DateKey }[] = [];
    for (const night of [...nights].sort()) {
        const last = stays.at(-1);
        if (last?.to === night) last.to = nextDayKey(night);
        else stays.push({ from: night, to: nextDayKey(night) });
    }
    return stays;
}

/**
 * Explains a 409 `UNIT_DATES_TAKEN`: "Coral ya está ocupada del 10 al 12.", a line per unit.
 *
 * @param input.error - What the API answered
 * @param input.isMonthKnown - The stay asked for starts and ends in the same month
 * @param input.dormIds - The units sold by the bed
 * @param input.words - The word for the units
 * @returns The lines. Empty when it is another error or the API named no unit
 */
export function describeTakenUnits({
    error,
    isMonthKnown,
    dormIds,
    words,
    locale,
    t
}: Pick<CalendarUnits, 'dormIds' | 'words'> & {
    readonly error: ApiError;
    readonly isMonthKnown: boolean;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): readonly string[] {
    if ((error.reason ?? error.code) !== 'UNIT_DATES_TAKEN') return [];
    const units = (error.details as { readonly units?: unknown } | null | undefined)?.units;
    const list = new Intl.ListFormat(toRegionalLocaleTag({ locale }), { type: 'conjunction' });
    return (Array.isArray(units) ? units : []).filter(isTakenUnit).map(({ unitId, name, dates }) =>
        t(
            `${ROOT}.block.${dormIds.has(unitId) ? 'takenDorm' : `taken.${words.gender}`}`,
            undefined,
            {
                name,
                dates: list.format(
                    joinNights(dates).map((stay) =>
                        formatStayDates({ ...stay, locale, t, isMonthKnown })
                    )
                )
            }
        )
    );
}
