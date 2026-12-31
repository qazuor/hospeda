/**
 * @file UnitCalendarGrid.tsx
 * @description The month of a complex or hotel (HOS-55): a table with a button per day and, over
 * it, a bar per occupancy.
 *
 * It is one stop of the Tab key: the arrows move between days and Enter opens the day. The bars
 * and "+N more" are shortcuts for the pointer, out of the Tab order; what they show belongs to the
 * day too.
 */

import { EditIcon, GoogleIcon, LockIcon, SynchronizeIcon } from '@repo/icons';
import { OccupancySourceEnum, type OwnerUnit } from '@repo/schemas';
import { type CSSProperties, type KeyboardEvent, useId, useMemo, useRef, useState } from 'react';
import { type DateKey, parseDateKey, toDateKey } from '@/lib/calendar/occupancy-calendar-grid';
import {
    MAX_DAY_ROWS,
    resolveUnitDayUse,
    type UnitBarSegment,
    type UnitCalendarDay,
    type UnitCalendarWeek,
    type UnitDayUse,
    type UnitOccupancy
} from '@/lib/calendar/unit-occupancy-bars';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { sourceFallbackLabel, sourceKeySuffix } from '../CalendarDayCell.client';
import sourceStyles from '../CalendarSection.module.css';
import type { UnitWords } from '../units/unit-words';
import styles from './UnitCalendarSection.module.css';

const ROOT = 'accommodation-units.editor.calendar';
const COMMON_ROOT = 'host.properties.editor.calendar';

/** The color and the mark of each origin. The mark is there because color alone says nothing. */
const SOURCE_LOOK = {
    [OccupancySourceEnum.MANUAL]: { className: sourceStyles.barManual, Icon: EditIcon },
    [OccupancySourceEnum.GOOGLE_CALENDAR]: { className: sourceStyles.barGoogle, Icon: GoogleIcon },
    [OccupancySourceEnum.AIRBNB]: { className: sourceStyles.barAirbnb, Icon: SynchronizeIcon },
    [OccupancySourceEnum.BOOKING]: { className: sourceStyles.barBooking, Icon: SynchronizeIcon },
    [OccupancySourceEnum.OTHER]: { className: sourceStyles.barOther, Icon: SynchronizeIcon }
} as const;

/** How many days each key moves. */
const KEY_STEPS: Readonly<Record<string, number>> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7
};

/** The day the owner opened. */
export type OpenedUnitDay = Pick<UnitCalendarDay, 'dateKey' | 'occupancies'> & UnitDayUse;

/** What the calendar opens. Without them it says that it is only for looking. */
export interface UnitCalendarHandlers {
    /** A day was opened, or its "+N more". */
    readonly onDayOpen?: (day: OpenedUnitDay) => void;
    /** A bar was opened. */
    readonly onBarOpen?: (occupancy: UnitOccupancy) => void;
}

/** Props of {@link UnitCalendarGrid}. */
export interface UnitCalendarGridProps extends UnitCalendarHandlers {
    readonly locale: SupportedLocale;
    /** Accessible name of the table. */
    readonly label: string;
    readonly weeks: readonly UnitCalendarWeek[];
    readonly units: readonly OwnerUnit[];
    /** The units that must all be taken for a day to be full. */
    readonly rentableIds: readonly string[];
    readonly words: UnitWords;
    readonly todayKey: DateKey;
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
    units,
    rentableIds,
    words,
    todayKey,
    onDayOpen,
    onBarOpen
}: UnitCalendarGridProps) {
    const { t, tPlural } = createTranslations(locale);
    const noteId = useId();
    const tableRef = useRef<HTMLTableElement>(null);
    const [focusedKey, setFocusedKey] = useState<DateKey | null>(null);
    const names = useMemo(() => new Map(units.map(({ id, name }) => [id, name])), [units]);
    const dayKeys = weeks.flatMap(({ days }) => days.flatMap((day) => day?.dateKey ?? []));
    const tabStop =
        [focusedKey, todayKey].find((key) => key !== null && dayKeys.includes(key)) ?? dayKeys[0];
    const isReadOnly = !onDayOpen || !onBarOpen;

    const formatDay = (date: Date): string =>
        formatDate({ date, locale, options: { day: 'numeric', month: 'long' } });

    function moveFocus(event: KeyboardEvent<HTMLTableElement>): void {
        const step = KEY_STEPS[event.key];
        const from = event.target instanceof HTMLElement ? event.target.dataset.day : undefined;
        if (step === undefined || from === undefined) return;
        // The arrows never scroll the page, not even at the edge of the month.
        event.preventDefault();
        const target = dayKeys[dayKeys.indexOf(from) + step];
        if (target === undefined) return;
        tableRef.current?.querySelector<HTMLElement>(`[data-day="${target}"]`)?.focus();
    }

    function nameSource(source: OccupancySourceEnum): string {
        return source === OccupancySourceEnum.MANUAL
            ? t(`${ROOT}.manual`)
            : t(`${COMMON_ROOT}.source.${sourceKeySuffix(source)}`, sourceFallbackLabel(source));
    }

    function renderBar({ occupancy, colStart, span, row, isStart, isEnd }: UnitBarSegment) {
        const { unitId, source, startKey, checkOutKey } = occupancy;
        const { className, Icon } = SOURCE_LOOK[source];
        const name = names.get(unitId) ?? '';
        const text = t(`${ROOT}.bar`, undefined, {
            name,
            source: nameSource(source),
            from: formatDay(parseDateKey({ dateKey: startKey })),
            to: formatDay(parseDateKey({ dateKey: checkOutKey }))
        });
        return (
            <button
                key={`${unitId}:${source}:${startKey}:${occupancy.externalEventId}:${colStart}`}
                type="button"
                tabIndex={-1}
                className={cn(
                    styles.bar,
                    className,
                    isStart && styles.barStart,
                    isEnd && styles.barEnd
                )}
                style={{ '--span': span, '--row': row } as CSSProperties}
                aria-label={text}
                title={text}
                aria-disabled={onBarOpen ? undefined : true}
                aria-describedby={onBarOpen ? undefined : noteId}
                onClick={() => onBarOpen?.(occupancy)}
            >
                <Icon
                    size={12}
                    weight="regular"
                    aria-hidden="true"
                    className={styles.barIcon}
                />
                <span className={styles.barName}>
                    {source === OccupancySourceEnum.MANUAL
                        ? name
                        : `${name} · ${nameSource(source)}`}
                </span>
                <span className={styles.barInitial}>{shortenUnitName({ name })}</span>
            </button>
        );
    }

    function renderDay({ date, dateKey, occupancies, hiddenCount }: UnitCalendarDay) {
        const use = resolveUnitDayUse({ occupancies, rentableIds });
        const isToday = dateKey === todayKey;
        const dayName = formatDay(date);
        const open = () => onDayOpen?.({ dateKey, occupancies, ...use });
        const disabledProps = onDayOpen
            ? {}
            : ({ 'aria-disabled': true, 'aria-describedby': noteId } as const);
        return (
            <>
                <button
                    type="button"
                    data-day={dateKey}
                    data-full={use.isFull || undefined}
                    tabIndex={dateKey === tabStop ? 0 : -1}
                    className={cn(
                        styles.day,
                        dateKey < todayKey && styles.dayPast,
                        isToday && styles.dayToday,
                        use.isFull && styles.dayFull
                    )}
                    aria-current={isToday ? 'date' : undefined}
                    aria-label={[
                        dayName,
                        tPlural(`${ROOT}.busy.${words.gender}`, use.busyCount),
                        tPlural(`${ROOT}.free`, use.freeCount),
                        ...(use.isFull ? [t(`${ROOT}.full`)] : [])
                    ].join(', ')}
                    {...disabledProps}
                    onFocus={() => setFocusedKey(dateKey)}
                    onClick={open}
                >
                    <span className={styles.dayNumber}>{date.getDate()}</span>
                    {use.isFull ? (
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
                        {...disabledProps}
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
        <>
            {isReadOnly ? (
                <p
                    id={noteId}
                    className={styles.note}
                >
                    {t(`${ROOT}.readOnly`)}
                </p>
            ) : null}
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
        </>
    );
}
