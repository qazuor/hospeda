/**
 * @file VenueReservationButton.client.tsx
 * @description The "Reservar" island of the public venue page (HOS-2275).
 *
 * The page is cached and session-blind, so this island resolves the visitor
 * client-side (`useAccountPermissions`, as `ListingReviewForm` does). A guest sees
 * a link to sign in that returns to the page; a signed-in visitor sees the
 * button that opens a native `<dialog>` with the request form.
 *
 * The request asks for a table (food line) or VIP (nightlife line) for a party
 * on a service date. The availability line answers only "is there room":
 * the API never publishes the capacity or a headcount. Sending the form is a
 * REQUEST: the venue answers within 24 hours, and the success message says so.
 *
 * HOS-2277 / HOS-2278: when the venue accepts groups the form offers "Es un grupo" with a
 * name, and when it has a birthday benefit it offers "Es mi cumpleaños" (see
 * `ReservationExtrasFields`). The public "Festejá tu cumple acá" block opens this form with
 * the birthday box already checked through the URL hash `#reservar-cumple` (read on mount and
 * on `hashchange`): a hash survives the island not being hydrated yet when the visitor
 * clicks, which a DOM event would not.
 *
 * Hydration: the page MUST use `client:visible` (or `client:idle`).
 *
 * @module components/venue/reservations/VenueReservationButton
 */

import { normalizeVenueReservationPhone } from '@repo/schemas';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    BIRTHDAY_BOOKING_HASH,
    type VenueBirthdayBenefitView
} from '@/lib/venue-reservations/birthday-benefit';
import {
    bookingWindow,
    isDateInBookingWindow,
    type ReservationKind,
    readReservationReason
} from '@/lib/venue-reservations/reservation-view';
import {
    fetchReservationAvailability,
    requestReservation
} from '@/lib/venue-reservations/reservations-api';
import { GROUP_NAME_MAX, ReservationExtrasFields } from './ReservationExtrasFields';
import { ReservationSuccess } from './ReservationSuccess';
import styles from './VenueReservationButton.module.css';

const GROUP_NAME_MIN = 3;
const GROUP_PARTY_MIN = 2;

const PARTY_MIN = 1;
const PARTY_MAX = 50;
const NOTE_MAX = 300;
/** Wait after the last change before asking the API whether there is room. */
const AVAILABILITY_DEBOUNCE_MS = 300;

/** Props of {@link VenueReservationButton}. */
export interface VenueReservationButtonProps {
    /** Venue listing id. */
    readonly venueId: string;
    /** Venue name, shown in the dialog title. */
    readonly venueName: string;
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** The kinds the venue offers, from the public payload (`TABLE` food, `VIP` nightlife). */
    readonly kinds: readonly ReservationKind[];
    /** Sign-in URL that returns to this page. */
    readonly signInHref: string;
    /** HOS-2277: the venue accepts named groups. */
    readonly groupEnabled?: boolean;
    /** HOS-2278: the venue's birthday benefit, or `null`/absent when it has none. */
    readonly birthdayBenefit?: VenueBirthdayBenefitView | null;
}

type AvailabilityState = 'idle' | 'checking' | 'available' | 'unavailable' | 'failed';

/**
 * Renders the booking entry point of a venue: a sign-in link for a guest, a
 * "Reservar" button and its request dialog for a signed-in visitor.
 *
 * @param props - See {@link VenueReservationButtonProps}.
 */
export function VenueReservationButton({
    venueId,
    venueName,
    locale,
    kinds,
    signInHref,
    groupEnabled = false,
    birthdayBenefit = null
}: VenueReservationButtonProps) {
    const { t } = createTranslations(locale);
    const { user, isResolved } = useAccountPermissions();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const alertRef = useRef<HTMLParagraphElement>(null);

    const [open, setOpen] = useState(false);
    const [kind, setKind] = useState<ReservationKind>(kinds[0] ?? 'TABLE');
    const [date, setDate] = useState('');
    const [time, setTime] = useState('');
    const [partySize, setPartySize] = useState('2');
    const [phone, setPhone] = useState('');
    const [note, setNote] = useState('');
    const [availability, setAvailability] = useState<AvailabilityState>('idle');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [shortCode, setShortCode] = useState<string | null>(null);
    const [isGroup, setIsGroup] = useState(false);
    const [groupName, setGroupName] = useState('');
    const [isBirthday, setIsBirthday] = useState(false);
    const [sentAsGroup, setSentAsGroup] = useState(false);

    const now = new Date();
    const range = bookingWindow({ now });
    const partyNumber = Number(partySize);
    const partyValid =
        Number.isInteger(partyNumber) && partyNumber >= PARTY_MIN && partyNumber <= PARTY_MAX;
    const dateValid = isDateInBookingWindow({ date, now });

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (open && !dialog.open) dialog.showModal();
        else if (!open && dialog.open) dialog.close();
    }, [open]);

    // "Is there room?" for the chosen date and party. Only answers yes or no.
    useEffect(() => {
        if (!open || !dateValid || !partyValid) {
            setAvailability('idle');
            return;
        }
        let cancelled = false;
        setAvailability('checking');
        const timer = window.setTimeout(() => {
            void (async () => {
                const result = await fetchReservationAvailability({
                    venueId,
                    date,
                    partySize: partyNumber
                });
                if (cancelled) return;
                if (result.ok) setAvailability(result.data.available ? 'available' : 'unavailable');
                else setAvailability('failed');
            })();
        }, AVAILABILITY_DEBOUNCE_MS);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [open, date, dateValid, partyValid, partyNumber, venueId]);

    // The public birthday block links here with a hash: open with the box checked.
    const signedIn = user !== null;
    useEffect(() => {
        if (!signedIn || !birthdayBenefit) return;
        const openBirthday = () => {
            setError(null);
            setShortCode(null);
            setIsBirthday(true);
            setOpen(true);
        };
        const openFromHash = () => {
            if (window.location.hash !== BIRTHDAY_BOOKING_HASH) return;
            openBirthday();
        };
        // `hashchange` does not fire when the URL already carries the hash (the visitor closed
        // the form and clicked the link again), so the click itself opens it too.
        const openFromClick = (event: MouseEvent) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            if (!target.closest(`a[href="${BIRTHDAY_BOOKING_HASH}"]`)) return;
            openBirthday();
        };
        openFromHash();
        window.addEventListener('hashchange', openFromHash);
        document.addEventListener('click', openFromClick);
        return () => {
            window.removeEventListener('hashchange', openFromHash);
            document.removeEventListener('click', openFromClick);
        };
    }, [signedIn, birthdayBenefit]);

    // Focus handling: the outcome (success or error) takes focus so a keyboard
    // or screen reader user lands on it.
    useEffect(() => {
        if (error) alertRef.current?.focus();
    }, [error]);

    const handleOpen = useCallback(() => {
        setError(null);
        setShortCode(null);
        setOpen(true);
    }, []);
    const handleClose = useCallback(() => setOpen(false), []);

    const handleSubmit = useCallback(
        async (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (submitting) return;
            const normalizedPhone = normalizeVenueReservationPhone({ input: phone });
            if (!dateValid) return setError(t('venue.reservations.errors.dateInvalid'));
            if (time === '') return setError(t('venue.reservations.errors.timeRequired'));
            if (!partyValid) return setError(t('venue.reservations.errors.partySizeInvalid'));
            if (normalizedPhone === null)
                return setError(t('venue.reservations.errors.phoneInvalid'));
            const asGroup = groupEnabled && isGroup;
            const trimmedName = groupName.trim();
            if (asGroup && partyNumber < GROUP_PARTY_MIN)
                return setError(t('venue.group.booking.errors.partyTooSmall'));
            if (
                asGroup &&
                (trimmedName.length < GROUP_NAME_MIN || trimmedName.length > GROUP_NAME_MAX)
            )
                return setError(t('venue.group.booking.errors.nameInvalid'));

            setSubmitting(true);
            setError(null);
            const result = await requestReservation({
                input: {
                    venueId,
                    kind,
                    date,
                    time,
                    partySize: partyNumber,
                    phone: normalizedPhone,
                    ...(note.trim() ? { note: note.trim() } : {}),
                    ...(asGroup ? { groupName: trimmedName } : {}),
                    ...(birthdayBenefit && isBirthday ? { isBirthday: true } : {})
                }
            });
            setSubmitting(false);

            if (result.ok) {
                setSentAsGroup(asGroup);
                setShortCode(result.data.reservation.shortCode);
                return;
            }
            if (result.error.status === 401) {
                window.location.assign(signInHref);
                return;
            }
            if (result.error.status === 403 && result.error.code === 'EMAIL_NOT_VERIFIED') {
                setError(t('venue.reservations.errors.emailNotVerified'));
                return;
            }
            const reason = readReservationReason({ error: result.error });
            setError(
                translateApiError({
                    error: { ...result.error, ...(reason ? { reason } : {}) },
                    locale,
                    fallback: t('venue.reservations.errors.generic')
                })
            );
        },
        [
            birthdayBenefit,
            dateValid,
            groupEnabled,
            groupName,
            isBirthday,
            isGroup,
            kind,
            locale,
            note,
            partyNumber,
            partyValid,
            phone,
            signInHref,
            submitting,
            t,
            time,
            date,
            venueId
        ]
    );

    // Until the session is settled `user === null` means «unknown», not «guest»:
    // never paint the sign-in call over a signed-in visitor.
    if (user === null && !isResolved) {
        return (
            <button
                type="button"
                className={styles.trigger}
                disabled
                aria-busy="true"
            >
                {t('venue.reservations.button')}
            </button>
        );
    }

    if (user === null) {
        return (
            <a
                className={styles.signIn}
                href={signInHref}
            >
                {t('venue.reservations.signInCta')}
            </a>
        );
    }

    const availabilityText: Record<AvailabilityState, string> = {
        idle: t('venue.reservations.availability.idle'),
        checking: t('venue.reservations.availability.checking'),
        available: t('venue.reservations.availability.available'),
        unavailable: t('venue.reservations.availability.unavailable'),
        failed: t('venue.reservations.availability.failed')
    };

    return (
        <>
            <button
                type="button"
                className={styles.trigger}
                onClick={handleOpen}
            >
                {t('venue.reservations.button')}
            </button>

            <dialog
                ref={dialogRef}
                className={`${styles.dialog} dialog-panel`}
                aria-labelledby="venue-reservation-title"
                onClose={() => setOpen(false)}
                onClick={(event) => {
                    if (event.target === dialogRef.current) handleClose();
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') handleClose();
                }}
            >
                <div className={styles.inner}>
                    <header className={styles.header}>
                        <h3
                            id="venue-reservation-title"
                            className={styles.title}
                        >
                            {t('venue.reservations.title', undefined, { name: venueName })}
                        </h3>
                        <button
                            type="button"
                            className={styles.close}
                            onClick={handleClose}
                            aria-label={t('venue.reservations.close')}
                        >
                            ×
                        </button>
                    </header>

                    <p className={styles.notice}>{t('venue.reservations.requestNotice')}</p>

                    {shortCode ? (
                        <ReservationSuccess
                            locale={locale}
                            shortCode={shortCode}
                            isGroup={sentAsGroup}
                        />
                    ) : (
                        <form
                            className={styles.form}
                            onSubmit={handleSubmit}
                            noValidate
                        >
                            {kinds.length === 1 && (
                                <p className={styles.kindOption}>
                                    <span className={styles.label}>
                                        {t('venue.reservations.fields.kind')}:
                                    </span>
                                    {t(`venue.reservations.kinds.${kind}`)}
                                </p>
                            )}
                            {kinds.length > 1 && (
                                <fieldset className={styles.kinds}>
                                    <legend className={styles.label}>
                                        {t('venue.reservations.fields.kind')}
                                    </legend>
                                    {kinds.map((option) => (
                                        <label
                                            key={option}
                                            className={styles.kindOption}
                                        >
                                            <input
                                                type="radio"
                                                name="reservation-kind"
                                                value={option}
                                                checked={kind === option}
                                                onChange={() => setKind(option)}
                                            />
                                            {t(`venue.reservations.kinds.${option}`)}
                                        </label>
                                    ))}
                                </fieldset>
                            )}

                            <label className={styles.field}>
                                <span className={styles.label}>
                                    {t('venue.reservations.fields.date')}
                                </span>
                                <input
                                    type="date"
                                    className={styles.input}
                                    value={date}
                                    min={range.min}
                                    max={range.max}
                                    onChange={(event) => setDate(event.target.value)}
                                    aria-describedby="venue-reservation-date-hint"
                                    required
                                />
                                <span
                                    id="venue-reservation-date-hint"
                                    className={styles.hint}
                                >
                                    {t('venue.reservations.fields.dateHint')}
                                </span>
                            </label>

                            <div className={styles.row}>
                                <label className={styles.field}>
                                    <span className={styles.label}>
                                        {t('venue.reservations.fields.time')}
                                    </span>
                                    <input
                                        type="time"
                                        className={styles.input}
                                        value={time}
                                        onChange={(event) => setTime(event.target.value)}
                                        required
                                    />
                                </label>
                                <label className={styles.field}>
                                    <span className={styles.label}>
                                        {t('venue.reservations.fields.partySize')}
                                    </span>
                                    <input
                                        type="number"
                                        className={styles.input}
                                        value={partySize}
                                        min={PARTY_MIN}
                                        max={PARTY_MAX}
                                        inputMode="numeric"
                                        onChange={(event) => setPartySize(event.target.value)}
                                        required
                                    />
                                </label>
                            </div>

                            <p
                                className={styles.availability}
                                data-state={availability}
                                role="status"
                                aria-live="polite"
                            >
                                {availabilityText[availability]}
                            </p>

                            <ReservationExtrasFields
                                locale={locale}
                                groupEnabled={groupEnabled}
                                benefit={birthdayBenefit}
                                isGroup={isGroup}
                                groupName={groupName}
                                isBirthday={isBirthday}
                                partySize={partyValid ? partyNumber : 0}
                                date={date}
                                onGroupChange={setIsGroup}
                                onGroupNameChange={setGroupName}
                                onBirthdayChange={setIsBirthday}
                            />

                            <label className={styles.field}>
                                <span className={styles.label}>
                                    {t('venue.reservations.fields.phone')}
                                </span>
                                <input
                                    type="tel"
                                    className={styles.input}
                                    value={phone}
                                    onChange={(event) => setPhone(event.target.value)}
                                    autoComplete="tel"
                                    aria-describedby="venue-reservation-phone-hint"
                                    required
                                />
                                <span
                                    id="venue-reservation-phone-hint"
                                    className={styles.hint}
                                >
                                    {t('venue.reservations.fields.phoneHint')}
                                </span>
                            </label>

                            <label className={styles.field}>
                                <span className={styles.label}>
                                    {t('venue.reservations.fields.note')}
                                </span>
                                <textarea
                                    className={styles.input}
                                    value={note}
                                    maxLength={NOTE_MAX}
                                    rows={3}
                                    placeholder={t('venue.reservations.fields.notePlaceholder')}
                                    onChange={(event) => setNote(event.target.value)}
                                />
                            </label>

                            {error && (
                                <p
                                    ref={alertRef}
                                    tabIndex={-1}
                                    role="alert"
                                    className={styles.error}
                                >
                                    {error}
                                </p>
                            )}

                            <button
                                type="submit"
                                className={styles.submit}
                                disabled={submitting}
                            >
                                {submitting
                                    ? t('venue.reservations.submitting')
                                    : t('venue.reservations.submit')}
                            </button>
                        </form>
                    )}
                </div>
            </dialog>
        </>
    );
}
