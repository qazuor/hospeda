/**
 * @file ExperienceReservationDialog.client.tsx
 * @description The «Pedir lugar» dialog of the public experience page
 * (HOS-1040). The page is cached and session-blind, so the departure rows are
 * plain sign-in links; this island resolves the visitor and, for a signed-in
 * one, opens the request form instead. Sending it is a REQUEST with no payment.
 *
 * Hydration: `client:idle`.
 *
 * @module components/experience/ExperienceReservationDialog
 */

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { experienceReservationsApi } from '@/lib/api/experience-reservations';
import { translateApiError } from '@/lib/api-errors';
import {
    type ReservationFormError,
    readDepartureReason,
    readRetryAfterMinutes,
    validateReservationForm
} from '@/lib/experience/departure-view';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from '../venue/reservations/VenueReservationButton.module.css';

/** What the island needs to know about a bookable departure. */
export interface ReservableDeparture {
    readonly id: string;
    /** Already formatted for the page's locale. */
    readonly label: string;
    readonly remaining: number | null;
}

/** Props of {@link ExperienceReservationDialog}. */
export interface ExperienceReservationDialogProps {
    readonly locale: SupportedLocale;
    readonly departures: readonly ReservableDeparture[];
    /** Sign-in URL that returns to this page. */
    readonly signInHref: string;
}

/** Selector of the sign-in links the island takes over. */
const TRIGGER = 'a[data-departure-reserve]';

/**
 * Renders the request dialog.
 *
 * @param props - See {@link ExperienceReservationDialogProps}.
 */
export function ExperienceReservationDialog({
    locale,
    departures,
    signInHref
}: ExperienceReservationDialogProps) {
    const { t, tPlural } = createTranslations(locale);
    const { user, isResolved } = useAccountPermissions();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const alertRef = useRef<HTMLParagraphElement>(null);
    const [selected, setSelected] = useState<ReservableDeparture | null>(null);
    const [partySize, setPartySize] = useState('1');
    const [contactName, setContactName] = useState('');
    const [contactPhone, setContactPhone] = useState('');
    const [note, setNote] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [sent, setSent] = useState<{ shortCode: string; expiresAt: string } | null>(null);
    const guest = isResolved && user === null;

    useEffect(() => {
        function onClick(event: MouseEvent) {
            if (!(event.target instanceof Element)) return;
            const link = event.target.closest<HTMLAnchorElement>(TRIGGER);
            if (!link) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            // A known guest follows the link to sign in and comes back.
            if (guest) return;
            const departure = departures.find((item) => item.id === link.dataset.departureReserve);
            if (!departure) return;
            event.preventDefault();
            link.focus({ preventScroll: true });
            setError('');
            setSent(null);
            setPartySize('1');
            setSelected(departure);
        }
        // Capture phase: Astro's ClientRouter listens on `document` in the
        // bubble phase and was registered first, so a bubble listener here runs
        // after it has already navigated. The router skips defaultPrevented clicks.
        document.addEventListener('click', onClick, { capture: true });
        return () => document.removeEventListener('click', onClick, { capture: true });
    }, [departures, guest]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (selected && !dialog.open) dialog.showModal();
        else if (!selected && dialog.open) dialog.close();
    }, [selected]);

    useEffect(() => {
        if (error) alertRef.current?.focus();
    }, [error]);

    const errorCopy: Record<ReservationFormError, string> = {
        partySize: t('listing.departures.request.errors.partySize'),
        name: t('listing.departures.request.errors.name'),
        phone: t('listing.departures.request.errors.phone')
    };

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (submitting || !selected) return;
        const checked = validateReservationForm({
            partySize,
            contactName,
            contactPhone,
            remaining: selected.remaining
        });
        if (!checked.ok) {
            setError(errorCopy[checked.error]);
            return;
        }
        setSubmitting(true);
        setError('');
        const result = await experienceReservationsApi.request({
            body: {
                departureId: selected.id,
                partySize: checked.partySize,
                contactName: checked.contactName,
                contactPhone: checked.contactPhone,
                ...(note.trim() ? { note: note.trim() } : {})
            }
        });
        setSubmitting(false);
        if (result.ok) {
            setSent(result.data.reservation);
            return;
        }
        if (result.error.status === 401) {
            window.location.assign(signInHref);
            return;
        }
        if (result.error.code === 'EMAIL_NOT_VERIFIED') {
            setError(t('listing.departures.request.errors.emailNotVerified'));
            return;
        }
        const waitMinutes = readRetryAfterMinutes({ error: result.error });
        if (waitMinutes !== null) {
            setError(
                tPlural('listing.departures.request.errors.rateLimited', waitMinutes, {
                    minutes: waitMinutes
                })
            );
            return;
        }
        const reason = readDepartureReason({ error: result.error });
        setError(
            reason
                ? t(`listing.departures.request.reasons.${reason}`)
                : translateApiError({ error: result.error, locale })
        );
    }

    const field = (
        label: string,
        input: React.InputHTMLAttributes<HTMLInputElement>,
        value: string,
        onChange: (value: string) => void
    ) => (
        <label className={styles.field}>
            <span className={styles.label}>{label}</span>
            <input
                {...input}
                className={styles.input}
                value={value}
                onChange={(event) => onChange(event.target.value)}
            />
        </label>
    );

    return (
        <dialog
            ref={dialogRef}
            className={`${styles.dialog} dialog-panel`}
            aria-labelledby="experience-reservation-title"
            onClose={() => setSelected(null)}
        >
            {selected && (
                <div className={styles.inner}>
                    <header className={styles.header}>
                        <h3
                            id="experience-reservation-title"
                            className={styles.title}
                        >
                            {t('listing.departures.request.title', undefined, {
                                date: selected.label
                            })}
                        </h3>
                        <button
                            type="button"
                            className={styles.close}
                            onClick={() => setSelected(null)}
                            aria-label={t('listing.departures.request.close')}
                        >
                            ×
                        </button>
                    </header>
                    <p className={styles.notice}>{t('listing.departures.request.notice')}</p>
                    {!isResolved && user === null && <p role="status">{t('common.loading')}</p>}
                    {guest && (
                        <a
                            className={styles.submit}
                            href={signInHref}
                        >
                            {t('listing.departures.request.signIn')}
                        </a>
                    )}
                    {user !== null && sent && (
                        <div
                            className={styles.success}
                            role="status"
                        >
                            <p className={styles.successTitle}>
                                {t('listing.departures.request.sent')}
                            </p>
                            <p>
                                {t('listing.departures.request.sentDetail', undefined, {
                                    code: sent.shortCode,
                                    date: new Intl.DateTimeFormat(locale, {
                                        dateStyle: 'medium',
                                        timeStyle: 'short',
                                        timeZone: 'America/Argentina/Buenos_Aires'
                                    }).format(new Date(sent.expiresAt))
                                })}
                            </p>
                            <a
                                className={styles.link}
                                href={buildUrl({ locale, path: 'mi-cuenta/reservas' })}
                            >
                                {t('listing.departures.request.myReservations')}
                            </a>
                        </div>
                    )}
                    {user !== null && !sent && (
                        <form
                            className={styles.form}
                            onSubmit={submit}
                            noValidate
                        >
                            {selected.remaining !== null && (
                                <p className={styles.hint}>
                                    {tPlural('listing.departures.remaining', selected.remaining)}
                                </p>
                            )}
                            {field(
                                t('listing.departures.request.partySize'),
                                {
                                    type: 'number',
                                    name: 'partySize',
                                    min: 1,
                                    max: Math.min(50, selected.remaining ?? 50),
                                    inputMode: 'numeric'
                                },
                                partySize,
                                setPartySize
                            )}
                            {field(
                                t('listing.departures.request.name'),
                                { type: 'text', name: 'contactName', autoComplete: 'name' },
                                contactName,
                                setContactName
                            )}
                            {field(
                                t('listing.departures.request.phone'),
                                { type: 'tel', name: 'contactPhone', autoComplete: 'tel' },
                                contactPhone,
                                setContactPhone
                            )}
                            {field(
                                t('listing.departures.request.note'),
                                { type: 'text', name: 'note', maxLength: 300 },
                                note,
                                setNote
                            )}
                            {error && (
                                <p
                                    ref={alertRef}
                                    className={styles.error}
                                    role="alert"
                                    tabIndex={-1}
                                >
                                    {error}
                                </p>
                            )}
                            <button
                                type="submit"
                                className={styles.submit}
                                disabled={submitting}
                            >
                                {t('listing.departures.request.send')}
                            </button>
                        </form>
                    )}
                </div>
            )}
        </dialog>
    );
}
