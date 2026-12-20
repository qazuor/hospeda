/**
 * @file ReservationSuccess.tsx
 * @description The confirmation shown after a reservation request was sent (HOS-2275),
 * with the extra line a named group gets (HOS-2277): the link to share appears only once
 * the venue accepts. It takes focus so a keyboard or screen reader user lands on it.
 *
 * @module components/venue/reservations/ReservationSuccess
 */

import { useEffect, useRef } from 'react';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './VenueReservationButton.module.css';

/** Props of {@link ReservationSuccess}. */
export interface ReservationSuccessProps {
    readonly locale: SupportedLocale;
    /** The short code of the request. */
    readonly shortCode: string;
    /** The request was a named group. */
    readonly isGroup: boolean;
}

/**
 * Renders the "request sent" message.
 *
 * @param props - See {@link ReservationSuccessProps}.
 */
export function ReservationSuccess({ locale, shortCode, isGroup }: ReservationSuccessProps) {
    const { t } = createTranslations(locale);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => ref.current?.focus(), []);
    return (
        <div
            ref={ref}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            className={styles.success}
        >
            <h4 className={styles.successTitle}>{t('venue.reservations.success.title')}</h4>
            <p>{t('venue.reservations.success.body')}</p>
            {isGroup && <p>{t('venue.group.booking.successHint')}</p>}
            <p className={styles.code}>
                {t('venue.reservations.success.code', undefined, { code: shortCode })}
            </p>
            <a
                className={styles.link}
                href={buildUrl({ locale, path: 'mi-cuenta/reservas' })}
            >
                {t('venue.reservations.success.viewMine')}
            </a>
        </div>
    );
}
