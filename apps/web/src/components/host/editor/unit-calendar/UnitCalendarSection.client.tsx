/**
 * @file UnitCalendarSection.client.tsx
 * @description The calendar of a complex or hotel, for its owner (HOS-55): the whole month with
 * every unit, also on a phone. A common listing keeps `CalendarSection`, which knows nothing of
 * this one: the page loads it apart.
 */

import type { AccommodationFamily, UnitNoun } from '@repo/schemas';
import { useMemo, useState } from 'react';
import { EmptyState } from '@/components/account/ui/EmptyState';
import { ErrorState } from '@/components/account/ui/ErrorState';
import { Field } from '@/components/account/ui/Field';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { Section } from '@/components/account/ui/Section';
import { Select } from '@/components/account/ui/Select';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { toDateKey } from '@/lib/calendar/occupancy-calendar-grid';
import { buildOccupancyBars } from '@/lib/calendar/unit-occupancy-bars';
import { formatMonthYearLabel } from '@/lib/format-utils';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { CalendarLegend } from '../CalendarLegend.client';
import { CalendarMonthHeader } from '../CalendarMonthHeader.client';
import { listRentableUnits } from '../units/unit-group-status';
import { buildUnitGroupUrl } from '../units/unit-pages';
import { readUnitWords } from '../units/unit-words';
import { UnitCalendarGrid, type UnitCalendarHandlers } from './UnitCalendarGrid';
import styles from './UnitCalendarSection.module.css';
import { UnitOriginMark } from './UnitOriginMark';
import {
    ALL_UNITS,
    buildFilterValue,
    readUnitFilter,
    resolveUnitFilter,
    writeUnitFilter
} from './unit-calendar-filter';
import { useUnitOccupancyMonth } from './use-unit-occupancy-month';

const ROOT = 'accommodation-units.editor.calendar';
const LIST_ROOT = 'accommodation-units.editor.list';

/** Props of {@link UnitCalendarSection}. */
export interface UnitCalendarSectionProps extends UnitCalendarHandlers {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: Exclude<AccommodationFamily, 'SINGLE'>;
    readonly unitNoun: UnitNoun;
    /** The status of the listing: it decides which units make a day full. */
    readonly publicationStatus: string;
}

/**
 * The calendar of a complex or hotel.
 *
 * @param props - See {@link UnitCalendarSectionProps}.
 */
export function UnitCalendarSection({
    locale,
    accommodationId,
    family,
    unitNoun,
    publicationStatus,
    onDayOpen,
    onBarOpen
}: UnitCalendarSectionProps) {
    const { t } = createTranslations(locale);
    const month = useUnitOccupancyMonth({ accommodationId });
    const { groups, rows, viewedMonth } = month;
    const [chosen, setChosen] = useState(() => readUnitFilter({ accommodationId }));
    const [todayKey] = useState(() => toDateKey({ date: new Date() }));
    // A hotel is always rented by the room, whatever word was stored.
    const words = readUnitWords({ unitNoun: family === 'HOTEL' ? 'ROOM' : unitNoun, t });
    const filter = useMemo(
        () => resolveUnitFilter({ groups: groups ?? [], value: chosen }),
        [groups, chosen]
    );
    const weeks = useMemo(
        () =>
            buildOccupancyBars({
                rows: rows ?? [],
                month: viewedMonth,
                unitIds: filter.units.map(({ id }) => id)
            }),
        [rows, viewedMonth, filter]
    );
    const occupancies = weeks.flatMap(({ days }) => days.flatMap((day) => day?.occupancies ?? []));
    const title = t(`${ROOT}.title.${words.gender}`, undefined, { nouns: words.nouns });
    const monthLabel = formatMonthYearLabel({ date: viewedMonth, locale });
    const hasNoUnits = groups?.every(({ units }) => units.length === 0) === true;
    const isReady = rows !== null && !hasNoUnits;

    return (
        <Section
            title={title}
            description={t(`${ROOT}.description.${words.gender}`, undefined, { noun: words.noun })}
            helpId={sectionHelpId({ vertical: 'accommodation', slug: 'calendario' })}
        >
            {groups !== null && !hasNoUnits ? (
                <Field
                    locale={locale}
                    label={t(`${ROOT}.filter.label`)}
                    idParts={{ prefix: 'unit-calendar', name: 'filter' }}
                    className={styles.filter}
                >
                    <Select
                        value={filter.value}
                        onChange={({ target: { value } }) => {
                            setChosen(value);
                            writeUnitFilter({ accommodationId, value });
                        }}
                    >
                        <option value={ALL_UNITS}>
                            {t(`${ROOT}.filter.all.${words.gender}`, undefined, {
                                nouns: words.nouns
                            })}
                        </option>
                        {groups.map(({ id: groupId, name: groupName, units }) => (
                            <optgroup
                                key={groupId}
                                label={groupName}
                            >
                                {units.length > 1 ? (
                                    <option
                                        value={buildFilterValue({ kind: 'group', id: groupId })}
                                    >
                                        {t(`${ROOT}.filter.group.${words.gender}`, undefined, {
                                            name: groupName
                                        })}
                                    </option>
                                ) : null}
                                {units.map(({ id, name }) => (
                                    <option
                                        key={id}
                                        value={buildFilterValue({ kind: 'unit', id })}
                                    >
                                        {name}
                                    </option>
                                ))}
                            </optgroup>
                        ))}
                    </Select>
                </Field>
            ) : null}

            {hasNoUnits ? (
                <EmptyState
                    variant="compact"
                    title={t(`${LIST_ROOT}.empty.${words.gender}`, undefined, { noun: words.noun })}
                    action={
                        <LinkButton href={buildUnitGroupUrl({ locale, accommodationId })}>
                            {t(`${LIST_ROOT}.add`, undefined, { noun: words.noun })}
                        </LinkButton>
                    }
                />
            ) : (
                <CalendarMonthHeader
                    locale={locale}
                    t={t}
                    viewedMonth={viewedMonth}
                    canGoPrev={month.canGoPrev}
                    onPrev={month.goPrev}
                    onNext={month.goNext}
                />
            )}

            {month.loadError ? (
                <ErrorState
                    variant="inline"
                    locale={locale}
                    description={t(`${ROOT}.loadError`)}
                    onRetry={month.reload}
                />
            ) : null}
            {month.isLoading ? (
                <Skeleton
                    shape="block"
                    locale={locale}
                    className={styles.skeleton}
                />
            ) : null}
            {isReady ? (
                <>
                    <UnitCalendarGrid
                        locale={locale}
                        label={`${title}, ${monthLabel}`}
                        weeks={weeks}
                        units={filter.units}
                        rentableIds={listRentableUnits({
                            units: filter.units,
                            publicationStatus
                        }).map(({ id }) => id)}
                        words={words}
                        todayKey={todayKey}
                        onDayOpen={onDayOpen}
                        onBarOpen={onBarOpen}
                    />
                    <CalendarLegend
                        t={t}
                        presentSources={new Set(occupancies.map(({ source }) => source))}
                        unitLabels={{
                            fullDay: t(`${ROOT}.fullDay`),
                            manual: t(`${ROOT}.manual`),
                            renderMark: (source) => <UnitOriginMark source={source} />
                        }}
                    />
                </>
            ) : null}
            <p
                className={styles.visuallyHidden}
                aria-live="polite"
            >
                {isReady ? monthLabel : ''}
            </p>
        </Section>
    );
}
