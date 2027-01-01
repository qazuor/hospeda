/**
 * @file DepartureRow.tsx
 * @description One departure in the owner's list (HOS-1040): date, status,
 * confirmed seats and pending requests, guide, notes and its actions, with the
 * inline «repeat weekly until» form.
 *
 * @module components/experience/DepartureRow
 */

import { type FormEvent, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { TextInput } from '@/components/account/ui/TextInput';
import { DEPARTURE_TIME_ZONE } from '@/lib/api/experience-departures';
import { hasDepartureStarted, REPEAT_MAX_WEEKS } from '@/lib/experience/departure-view';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './ExperienceDepartures.module.css';

/** The row the owner list renders. */
export interface OwnerDepartureRow {
    readonly id: string;
    readonly startsAt: string;
    readonly capacity: number | null;
    readonly status: 'SCHEDULED' | 'FULL' | 'CANCELLED';
    readonly notes: string | null;
    readonly guideId: string | null;
    readonly confirmed: number;
    readonly pending: number;
}

/** Props of {@link DepartureRow}. */
export interface DepartureRowProps {
    readonly locale: SupportedLocale;
    readonly departure: OwnerDepartureRow;
    readonly guideName: string | null;
    /** The plan allows creating and editing. */
    readonly enabled: boolean;
    readonly busy: boolean;
    /** Where the owner answers reservations. */
    readonly reservationsHref: string;
    readonly onEdit: () => void;
    readonly onCancel: () => void;
    readonly onDelete: () => void;
    readonly onRepeat: (until: string) => void;
}

const STATES = { SCHEDULED: 'scheduled', FULL: 'full', CANCELLED: 'cancelled' } as const;
const DAY_MS = 86_400_000;

/** Date and time of a departure, as the owner list and its dialogs name it. */
export function formatDepartureDateTime({
    startsAt,
    locale
}: {
    readonly startsAt: string;
    readonly locale: SupportedLocale;
}): string {
    return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: DEPARTURE_TIME_ZONE
    }).format(new Date(startsAt));
}

/**
 * Renders one owner departure.
 *
 * @param props - See {@link DepartureRowProps}.
 */
export function DepartureRow({
    locale,
    departure,
    guideName,
    enabled,
    busy,
    reservationsHref,
    onEdit,
    onCancel,
    onDelete,
    onRepeat
}: DepartureRowProps) {
    const { t, tPlural } = createTranslations(locale);
    const [repeating, setRepeating] = useState(false);
    const cancelled = departure.status === 'CANCELLED';
    const started = hasDepartureStarted({ startsAt: departure.startsAt, now: Date.now() });
    // A departure that already happened can no longer be cancelled.
    const done = !cancelled && started;
    const date = formatDepartureDateTime({ startsAt: departure.startsAt, locale });
    const day = (offset: number) =>
        new Date(Date.parse(departure.startsAt) - 3 * 3_600_000 + offset * DAY_MS)
            .toISOString()
            .slice(0, 10);

    // The server skips the weeks already past, so the range counts from today.
    const firstWeek = Math.max(
        1,
        Math.floor((Date.now() - Date.parse(departure.startsAt)) / (7 * DAY_MS)) + 1
    );

    function submitRepeat(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const until = String(new FormData(event.currentTarget).get('until') ?? '');
        if (!until) return;
        setRepeating(false);
        onRepeat(until);
    }

    return (
        <li
            className={styles.row}
            data-departure={departure.id}
        >
            <time dateTime={departure.startsAt}>{date}</time>
            <span>{t(`listing.departures.${done ? 'done' : STATES[departure.status]}`)}</span>
            <span>
                {departure.capacity === null
                    ? tPlural('listing.departures.confirmedSeats', departure.confirmed)
                    : t('listing.departures.confirmedOfCapacity', undefined, {
                          confirmed: departure.confirmed,
                          capacity: departure.capacity
                      })}
            </span>
            {(departure.pending > 0 || departure.confirmed > 0) && (
                <a href={reservationsHref}>
                    {departure.pending > 0
                        ? tPlural('listing.departures.pendingRequests', departure.pending)
                        : t('listing.departures.seeReservations')}
                </a>
            )}
            {guideName && (
                <span>
                    {t('listing.departures.guide.label')}: {guideName}
                </span>
            )}
            {departure.notes && <p className={styles.notes}>{departure.notes}</p>}
            <div className={styles.actions}>
                {enabled && (
                    <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={onEdit}
                    >
                        {t('listing.departures.edit')}
                    </Button>
                )}
                {enabled && !cancelled && (
                    <Button
                        variant="secondary"
                        disabled={busy}
                        aria-expanded={repeating}
                        onClick={() => setRepeating((open) => !open)}
                    >
                        {t('listing.departures.repeat.action')}
                    </Button>
                )}
                {!cancelled && !started && (
                    <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={onCancel}
                    >
                        {t('listing.departures.cancel')}
                    </Button>
                )}
                <Button
                    variant="danger-ghost"
                    disabled={busy}
                    onClick={onDelete}
                >
                    {t('listing.departures.delete')}
                </Button>
            </div>
            {repeating && (
                <form
                    className={styles.repeat}
                    onSubmit={submitRepeat}
                >
                    <Field
                        locale={locale}
                        idParts={{ prefix: `repeat-${departure.id}`, name: 'until' }}
                        label={t('listing.departures.repeat.until')}
                        required
                    >
                        <TextInput
                            name="until"
                            type="date"
                            required
                            min={day(firstWeek * 7)}
                            max={day((firstWeek + REPEAT_MAX_WEEKS - 1) * 7)}
                        />
                    </Field>
                    <Button
                        type="submit"
                        disabled={busy}
                    >
                        {t('listing.departures.repeat.confirm')}
                    </Button>
                </form>
            )}
        </li>
    );
}
