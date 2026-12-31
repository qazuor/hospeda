/**
 * @file UnitDayDialog.client.tsx
 * @description One day of the calendar of a complex or hotel (HOS-55): how taken it is and
 * everything that takes a unit that night, also what has no bar. From here the owner opens an
 * occupancy or marks another one.
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { Button } from '@/components/account/ui/Button';
import { Dialog } from '@/components/account/ui/Dialog';
import { ErrorState } from '@/components/account/ui/ErrorState';
import type { DateKey } from '@/lib/calendar/occupancy-calendar-grid';
import type { UnitOccupancy } from '@/lib/calendar/unit-occupancy-bars';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { UnitOriginMark } from './UnitOriginMark';
import styles from './unit-calendar-dialogs.module.css';
import {
    type CalendarUnits,
    describeDayUse,
    formatDayKey,
    formatStayDates,
    nameSource
} from './unit-calendar-text';

const ROOT = 'accommodation-units.editor.calendar';

/** Props of {@link UnitDayDialog}. */
export interface UnitDayDialogProps {
    readonly locale: SupportedLocale;
    readonly dateKey: DateKey;
    /** Everything that takes a unit that night. */
    readonly occupancies: readonly UnitOccupancy[];
    readonly calendar: CalendarUnits;
    /** Before today nothing new can be marked. */
    readonly isPast: boolean;
    /** The month could not be read again: what is taken is not known. */
    readonly loadError: boolean;
    readonly onRetry: () => void;
    readonly onStayOpen: (occupancy: UnitOccupancy) => void;
    readonly onMark: () => void;
    readonly onClose: () => void;
}

/**
 * The day.
 *
 * @param props - See {@link UnitDayDialogProps}.
 */
export function UnitDayDialog({
    locale,
    dateKey,
    occupancies,
    calendar,
    isPast,
    loadError,
    onRetry,
    onStayOpen,
    onMark,
    onClose
}: UnitDayDialogProps) {
    const translations = createTranslations(locale);
    const { t } = translations;
    const { units, rentableIds, dormIds, words } = calendar;
    const names = new Map(units.map(({ id, name }) => [id, name]));
    const busyIds = new Set(occupancies.map(({ unitId }) => unitId));
    const dormsWithRoom = units.filter(
        ({ id }) => dormIds.has(id) && rentableIds.includes(id) && !busyIds.has(id)
    );
    const canMark = !isPast && units.some(({ id }) => !busyIds.has(id));
    const isOnlyDorms = units.every(({ id }) => dormIds.has(id));
    const date = formatDayKey({ dateKey, locale });
    const markKey =
        occupancies.length > 0
            ? isOnlyDorms
                ? 'day.markOtherDorm'
                : `day.markOther.${words.gender}`
            : isOnlyDorms
              ? 'block.titleDorm'
              : `block.title.${words.gender}`;

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
            title={date}
            description={
                loadError ? undefined : describeDayUse({ occupancies, calendar, translations })
            }
            locale={locale}
            size="sm"
            footer={
                canMark ? (
                    <Button
                        size="lg"
                        onClick={onMark}
                    >
                        {t(`${ROOT}.${markKey}`)}
                    </Button>
                ) : undefined
            }
        >
            {loadError ? (
                <ErrorState
                    variant="inline"
                    locale={locale}
                    description={t(`${ROOT}.loadError`)}
                    onRetry={onRetry}
                />
            ) : occupancies.length + dormsWithRoom.length === 0 ? (
                <p className={styles.hint}>{t(`${ROOT}.day.none`)}</p>
            ) : (
                <ul
                    className={styles.list}
                    aria-label={t(`${ROOT}.day.list`, undefined, { date })}
                >
                    {occupancies.map((occupancy) => {
                        const { unitId, source, externalEventId, startKey, checkOutKey, note } =
                            occupancy;
                        const isDorm = dormIds.has(unitId);
                        const stay = formatStayDates({
                            from: startKey,
                            to: checkOutKey,
                            locale,
                            t
                        });
                        return (
                            <li key={`${unitId}:${source}:${externalEventId}:${startKey}`}>
                                <button
                                    type="button"
                                    className={styles.stay}
                                    onClick={() => onStayOpen(occupancy)}
                                >
                                    <span>
                                        {names.get(unitId)}
                                        {isDorm ? ` · ${t(`${ROOT}.full`)}` : ''}
                                    </span>{' '}
                                    <span className={styles.stayDetail}>
                                        <UnitOriginMark source={source} />{' '}
                                        {`${nameSource({ source, t })}, ${stay}`}
                                    </span>
                                    {source === OccupancySourceEnum.MANUAL && note ? (
                                        <>
                                            {' '}
                                            <span className={styles.stayDetail}>{note}</span>
                                        </>
                                    ) : null}
                                </button>
                            </li>
                        );
                    })}
                    {dormsWithRoom.map(({ id, name }) => (
                        <li
                            key={id}
                            className={styles.room}
                        >
                            {`${name} · ${t(`${ROOT}.dorm.free`)}`}
                        </li>
                    ))}
                </ul>
            )}
        </Dialog>
    );
}
