/**
 * @file UnitCalendarSection.client.tsx
 * @description The calendar of a complex or hotel, for its owner (HOS-55): the whole month with
 * every unit, also on a phone. A common listing keeps `CalendarSection`, which knows nothing of
 * this one: the page loads it apart.
 */

import { type AccommodationFamily, resolveUnitNoun, type UnitNoun } from '@repo/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '@/components/account/ui/EmptyState';
import { ErrorState } from '@/components/account/ui/ErrorState';
import { Field } from '@/components/account/ui/Field';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { Section } from '@/components/account/ui/Section';
import { Select } from '@/components/account/ui/Select';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { type DateKey, toDateKey } from '@/lib/calendar/occupancy-calendar-grid';
import { buildOccupancyBars, type UnitOccupancy } from '@/lib/calendar/unit-occupancy-bars';
import { formatMonthYearLabel } from '@/lib/format-utils';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import { CalendarLegend } from '../CalendarLegend.client';
import { CalendarMonthHeader } from '../CalendarMonthHeader.client';
import { listRentableUnits } from '../units/unit-group-status';
import { buildUnitGroupUrl } from '../units/unit-pages';
import { readUnitWords } from '../units/unit-words';
import { BlockUnitsDialog } from './BlockUnitsDialog.client';
import { UnitCalendarGrid } from './UnitCalendarGrid';
import styles from './UnitCalendarSection.module.css';
import { UnitConnectionsSummary } from './UnitConnectionsSummary.client';
import { UnitDayDialog } from './UnitDayDialog.client';
import { UnitOccupancyDialog } from './UnitOccupancyDialog.client';
import { UnitOriginMark } from './UnitOriginMark';
import {
    ALL_UNITS,
    buildFilterValue,
    readUnitFilter,
    resolveUnitFilter,
    writeUnitFilter
} from './unit-calendar-filter';
import { type CalendarUnits, findSameStay } from './unit-calendar-text';
import { useUnitOccupancyMonth } from './use-unit-occupancy-month';

const ROOT = 'accommodation-units.editor.calendar';
const LIST_ROOT = 'accommodation-units.editor.list';

/** Props of {@link UnitCalendarSection}. */
export interface UnitCalendarSectionProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: Exclude<AccommodationFamily, 'SINGLE'>;
    readonly unitNoun: UnitNoun;
    /** The status of the listing: it decides which units make a day full. */
    readonly publicationStatus: string;
    /** The name of the listing. */
    readonly listingName?: string;
}

/** The day that is open. `occupancies` is what it had the last time the month was read. */
interface OpenDay {
    readonly dateKey: DateKey;
    readonly occupancies: readonly UnitOccupancy[];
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
    listingName
}: UnitCalendarSectionProps) {
    const { t } = createTranslations(locale);
    const month = useUnitOccupancyMonth({ accommodationId });
    const { groups, rows, viewedMonth } = month;
    const [chosen, setChosen] = useState(() => readUnitFilter({ accommodationId }));
    const [todayKey] = useState(() => toDateKey({ date: new Date() }));
    const words = readUnitWords({ unitNoun: resolveUnitNoun({ family, unitNoun }), t });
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
    const days = weeks.flatMap((week) => week.days.flatMap((day) => day ?? []));
    const occupancies = days.flatMap((day) => day.occupancies);
    const calendar: CalendarUnits = {
        units: filter.units,
        rentableIds: listRentableUnits({ units: filter.units, publicationStatus }).map(
            ({ id }) => id
        ),
        dormIds: new Set(
            groups?.flatMap(({ saleMode, units }) =>
                saleMode === 'BED' ? units.map(({ id }) => id) : []
            )
        ),
        words
    };
    const title = t(`${ROOT}.title.${words.gender}`, undefined, { nouns: words.nouns });
    const monthLabel = formatMonthYearLabel({ date: viewedMonth, locale });
    const hasNoUnits = groups?.every(({ units }) => units.length === 0) === true;
    const isReady = rows !== null && !hasNoUnits;
    const [day, setDay] = useState<OpenDay | null>(null);
    const [stay, setStay] = useState<UnitOccupancy | null>(null);
    const [isMarking, setIsMarking] = useState(false);
    const monthRef = useRef<HTMLDivElement>(null);
    /** The day that takes the focus when the dialogs close and their button is not there any more. */
    const returnKeyRef = useRef<DateKey | null>(null);
    const isDialogOpen = day !== null || stay !== null;
    // What the calendar shows now of the stay that is open: reading it again may have changed it.
    const freshStay = stay && findSameStay({ stay, occupancies });
    const occupanciesOf = (dateKey: DateKey): readonly UnitOccupancy[] =>
        days.find((one) => one.dateKey === dateKey)?.occupancies ?? [];

    // Reading the month again draws a new grid, and the focus goes with the old one. It waits on
    // the month and goes to the day, unless the owner already moved it somewhere else.
    useEffect(() => {
        const key = returnKeyRef.current;
        if (isDialogOpen || key === null) return;
        const active = document.activeElement;
        const isLost = active === null || active === document.body || active === monthRef.current;
        if (isLost && !isReady) {
            monthRef.current?.focus();
            return;
        }
        returnKeyRef.current = null;
        if (isLost) monthRef.current?.querySelector<HTMLElement>(`[data-day="${key}"]`)?.focus();
    }, [isDialogOpen, isReady]);

    function openDay(dateKey: DateKey): void {
        returnKeyRef.current = dateKey;
        setDay({ dateKey, occupancies: occupanciesOf(dateKey) });
    }

    function openBar(occupancy: UnitOccupancy): void {
        // A stay from last month has no first day here: it is drawn from the first of this one.
        returnKeyRef.current =
            days.find(({ dateKey }) => dateKey >= occupancy.startKey)?.dateKey ?? null;
        setStay(occupancy);
    }

    function finish(message: string): void {
        setDay(null);
        setStay(null);
        setIsMarking(false);
        addToast({ type: 'success', message });
        month.reload();
    }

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

            {/* biome-ignore lint/a11y/useSemanticElements: a fieldset groups the controls of a form */}
            <div
                ref={monthRef}
                role="group"
                aria-label={title}
                tabIndex={-1}
                data-failed={month.loadError || undefined}
                className={styles.month}
            >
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
                            calendar={calendar}
                            todayKey={todayKey}
                            onDayOpen={openDay}
                            onBarOpen={openBar}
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
            </div>
            <p
                className={styles.visuallyHidden}
                aria-live="polite"
            >
                {isReady ? monthLabel : ''}
            </p>

            {groups ? (
                <UnitConnectionsSummary
                    locale={locale}
                    accommodationId={accommodationId}
                    listingName={listingName}
                    units={groups.flatMap(({ units }) => units)}
                    words={words}
                    onSynced={month.reload}
                />
            ) : null}

            {day ? (
                <UnitDayDialog
                    locale={locale}
                    dateKey={day.dateKey}
                    occupancies={isReady ? occupanciesOf(day.dateKey) : day.occupancies}
                    calendar={calendar}
                    isPast={day.dateKey < todayKey}
                    loadError={month.loadError}
                    onRetry={month.reload}
                    onStayOpen={setStay}
                    onMark={() => setIsMarking(true)}
                    onClose={() => setDay(null)}
                />
            ) : null}
            {stay ? (
                <UnitOccupancyDialog
                    locale={locale}
                    accommodationId={accommodationId}
                    occupancy={freshStay ?? stay}
                    isGone={isReady && freshStay === null}
                    name={filter.units.find(({ id }) => id === stay.unitId)?.name ?? ''}
                    isDorm={calendar.dormIds.has(stay.unitId)}
                    onRemoved={finish}
                    onStale={({ freedUntil } = {}) => {
                        if (freedUntil) setStay({ ...stay, startKey: freedUntil });
                        month.reload();
                    }}
                    onClose={() => setStay(null)}
                />
            ) : null}
            {day && isMarking ? (
                <BlockUnitsDialog
                    locale={locale}
                    accommodationId={accommodationId}
                    calendar={calendar}
                    dateKey={day.dateKey}
                    todayKey={todayKey}
                    onSaved={finish}
                    onStale={month.reload}
                    onClose={() => setIsMarking(false)}
                />
            ) : null}
        </Section>
    );
}
