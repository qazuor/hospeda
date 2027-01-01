/**
 * @file UnitCalendarGrid.tsx
 * @description The month of a complex or hotel (HOS-55): a table with a button per day and, over
 * it, a bar per occupancy.
 *
 * It is one stop of the Tab key: the arrows move between days and Enter opens the day. The bars
 * and "+N more" are shortcuts for the pointer, out of the Tab order; what they show belongs to the
 * day too.
 */

import { LockIcon } from '@repo/icons';
import { OccupancySourceEnum } from '@repo/schemas';
import { type CSSProperties, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { type DateKey, toDateKey } from '@/lib/calendar/occupancy-calendar-grid';
import {
    MAX_DAY_ROWS,
    resolveUnitDayUse,
    type UnitBarSegment,
    type UnitCalendarDay,
    type UnitCalendarWeek,
    type UnitOccupancy
} from '@/lib/calendar/unit-occupancy-bars';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import sourceStyles from '../CalendarSection.module.css';
import styles from './UnitCalendarSection.module.css';
import { UnitOriginMark } from './UnitOriginMark';
import {
    type CalendarUnits,
    changesYear,
    describeDayUse,
    formatDayKey,
    nameSource
} from './unit-calendar-text';

const ROOT = 'accommodation-units.editor.calendar';
const COMMON_ROOT = 'host.properties.editor.calendar';

/** The color of each origin. {@link UnitOriginMark} says the same without color. */
const SOURCE_CLASS = {
    [OccupancySourceEnum.MANUAL]: sourceStyles.barManual,
    [OccupancySourceEnum.GOOGLE_CALENDAR]: sourceStyles.barGoogle,
    [OccupancySourceEnum.AIRBNB]: sourceStyles.barAirbnb,
    [OccupancySourceEnum.BOOKING]: sourceStyles.barBooking,
    [OccupancySourceEnum.OTHER]: sourceStyles.barOther
} as const;

/** How many days each key moves. */
const KEY_STEPS: Readonly<Record<string, number>> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7
};

/** Props of {@link UnitCalendarGrid}. */
export interface UnitCalendarGridProps {
    readonly locale: SupportedLocale;
    /** Accessible name of the table. */
    readonly label: string;
    readonly weeks: readonly UnitCalendarWeek[];
    readonly calendar: CalendarUnits;
    readonly todayKey: DateKey;
    /** A day was opened, or its "+N more". */
    readonly onDayOpen: (dateKey: DateKey) => void;
    /** A bar was opened. */
    readonly onBarOpen: (occupancy: UnitOccupancy) => void;
}

/**
 * What a bar shows on a narrow screen: the initial and the number of the unit, so "Cabaña 1" and
 * "Cabaña 2" are not both "C".
 */
export function shortenUnitName({ name }: { readonly name: string }): string {
    const trimmed = name.trim();
    const initial = [...trimmed][0]?.toLocaleUpperCase() ?? '';
    const number = /\d+$/.exec(trimmed)?.[0] ?? '';
    return initial === number[0] ? number : `${initial}${number}`;
}

/**
 * The month of a complex or hotel.
 *
 * @param props - See {@link UnitCalendarGridProps}.
 */
export function UnitCalendarGrid({
    locale,
    label,
    weeks,
    calendar,
    todayKey,
    onDayOpen,
    onBarOpen
}: UnitCalendarGridProps) {
    const translations = createTranslations(locale);
    const { t } = translations;
    const { units, rentableIds } = calendar;
    const tableRef = useRef<HTMLTableElement>(null);
    const [focusedKey, setFocusedKey] = useState<DateKey | null>(null);
    const names = useMemo(() => new Map(units.map(({ id, name }) => [id, name])), [units]);
    const dayKeys = weeks.flatMap(({ days }) => days.flatMap((day) => day?.dateKey ?? []));
    const tabStop =
        [focusedKey, todayKey].find((key) => key !== null && dayKeys.includes(key)) ?? dayKeys[0];

    function moveFocus(event: KeyboardEvent<HTMLTableElement>): void {
        // With a modifier the key belongs to the browser: Alt and the left arrow go back.
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const step = KEY_STEPS[event.key];
        const from = event.target instanceof HTMLElement ? event.target.dataset.day : undefined;
        if (step === undefined || from === undefined) return;
        // The arrows never scroll the page, not even at the edge of the month.
        event.preventDefault();
        const target = dayKeys[dayKeys.indexOf(from) + step];
        if (target === undefined) return;
        tableRef.current?.querySelector<HTMLElement>(`[data-day="${target}"]`)?.focus();
    }

    function renderBar({ occupancy, colStart, span, row, isStart, isEnd }: UnitBarSegment) {
        const { unitId, source, startKey, checkOutKey } = occupancy;
        const name = names.get(unitId) ?? '';
        const withYear = changesYear({ from: startKey, to: checkOutKey });
        const text = t(`${ROOT}.bar`, undefined, {
            name,
            source: nameSource({ source, t }),
            from: formatDayKey({ dateKey: startKey, locale, withYear }),
            to: formatDayKey({ dateKey: checkOutKey, locale, withYear })
        });
        return (
            <button
                key={`${unitId}:${source}:${startKey}:${occupancy.externalEventId}:${colStart}`}
                type="button"
                tabIndex={-1}
                className={cn(
                    styles.bar,
                    SOURCE_CLASS[source],
                    isStart && styles.barStart,
                    isEnd && styles.barEnd
                )}
                style={{ '--span': span, '--row': row } as CSSProperties}
                aria-label={text}
                title={text}
                onClick={() => onBarOpen(occupancy)}
            >
                <UnitOriginMark source={source} />
                <span className={styles.barName}>
                    {source === OccupancySourceEnum.MANUAL
                        ? name
                        : `${name} · ${nameSource({ source, t })}`}
                </span>
                <span className={styles.barInitial}>{shortenUnitName({ name })}</span>
            </button>
        );
    }

    function renderDay({ date, dateKey, occupancies, hiddenCount }: UnitCalendarDay) {
        const { isFull } = resolveUnitDayUse({ occupancies, rentableIds });
        const isToday = dateKey === todayKey;
        const dayName = formatDayKey({ dateKey, locale });
        const open = () => onDayOpen(dateKey);
        return (
            <>
                <button
                    type="button"
                    data-day={dateKey}
                    data-full={isFull || undefined}
                    tabIndex={dateKey === tabStop ? 0 : -1}
                    className={cn(
                        styles.day,
                        dateKey < todayKey && styles.dayPast,
                        isToday && styles.dayToday,
                        isFull && styles.dayFull
                    )}
                    aria-current={isToday ? 'date' : undefined}
                    aria-label={`${dayName}, ${describeDayUse({ occupancies, calendar, translations })}`}
                    onFocus={() => setFocusedKey(dateKey)}
                    onClick={open}
                >
                    <span className={styles.dayNumber}>{date.getDate()}</span>
                    {isFull ? (
                        <span className={styles.fullMark}>
                            <LockIcon
                                size={12}
                                weight="regular"
                                aria-hidden="true"
                            />
                            <span className={styles.fullText}>{t(`${ROOT}.full`)}</span>
                        </span>
                    ) : null}
                </button>
                {hiddenCount > 0 ? (
                    <button
                        type="button"
                        tabIndex={-1}
                        className={styles.more}
                        style={{ '--row': MAX_DAY_ROWS - 1 } as CSSProperties}
                        aria-label={t(`${ROOT}.more`, undefined, {
                            count: occupancies.length,
                            date: dayName
                        })}
                        onClick={open}
                    >
                        <span className={styles.barName}>
                            {t(`${COMMON_ROOT}.moreEvents`, undefined, { count: hiddenCount })}
                        </span>
                        <span className={styles.barInitial}>
                            {t(`${COMMON_ROOT}.moreEventsShort`, undefined, {
                                count: hiddenCount
                            })}
                        </span>
                    </button>
                ) : null}
            </>
        );
    }

    return (
        <table
            ref={tableRef}
            // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: the arrows move between its days, which is what a grid is
            role="grid"
            aria-label={label}
            className={styles.table}
            onKeyDown={moveFocus}
        >
            <thead>
                <tr>
                    {Array.from({ length: 7 }, (_, index) => {
                        // 1 January 2024 is a Monday.
                        const date = new Date(2024, 0, 1 + index);
                        return (
                            <th
                                key={toDateKey({ date })}
                                scope="col"
                                className={styles.weekday}
                            >
                                <span aria-hidden="true">
                                    {formatDate({
                                        date,
                                        locale,
                                        options: { weekday: 'short' }
                                    })}
                                </span>
                                <span className={styles.visuallyHidden}>
                                    {formatDate({
                                        date,
                                        locale,
                                        options: { weekday: 'long' }
                                    })}
                                </span>
                            </th>
                        );
                    })}
                </tr>
            </thead>
            <tbody>
                {weeks.map(({ days, segments }) => (
                    <tr key={days.find((day) => day !== null)?.dateKey}>
                        {days.map((day, column) =>
                            day ? (
                                <td
                                    key={day.dateKey}
                                    className={styles.cell}
                                >
                                    {renderDay(day)}
                                    {segments
                                        .filter(({ colStart }) => colStart === column)
                                        .map(renderBar)}
                                </td>
                            ) : (
                                <td
                                    // biome-ignore lint/suspicious/noArrayIndexKey: an empty cell is only its column
                                    key={column}
                                    className={cn(styles.cell, styles.outside)}
                                />
                            )
                        )}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
