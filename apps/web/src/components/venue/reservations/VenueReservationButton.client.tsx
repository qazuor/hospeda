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
import { flushSync } from 'react-dom';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    BIRTHDAY_BOOKING_HASH,
    type VenueBirthdayBenefitView
} from '@/lib/venue-reservations/birthday-benefit';
import {
    getReservationFieldErrors,
    RESERVATION_FIELDS,
    type ReservationField,
    type ReservationFieldErrors,
    reservationFieldId
} from '@/lib/venue-reservations/reservation-form-errors';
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
import { GROUP_NAME_MAX } from './ReservationExtrasFields';
import { type AvailabilityState, ReservationFormFields } from './ReservationFormFields';
import { ReservationSuccess } from './ReservationSuccess';
import styles from './VenueReservationButton.module.css';

const GROUP_NAME_MIN = 3;
const GROUP_PARTY_MIN = 2;

const PARTY_MIN = 1;
const PARTY_MAX = 50;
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
    const [fieldErrors, setFieldErrors] = useState<ReservationFieldErrors>({});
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
    const clearFieldError = (field: ReservationField) =>
        setFieldErrors(({ [field]: _cleared, ...rest }) => rest);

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
        setFieldErrors({});
        setShortCode(null);
        setOpen(true);
    }, []);
    const handleClose = useCallback(() => setOpen(false), []);

    const handleSubmit = useCallback(
        async (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (submitting) return;
            const normalizedPhone = normalizeVenueReservationPhone({ input: phone });
            const asGroup = groupEnabled && isGroup;
            const trimmedName = groupName.trim();
            const errors = getReservationFieldErrors({
                dateValid,
                time,
                partyValid,
                phone: normalizedPhone,
                group: asGroup
                    ? {
                          partyTooSmall: partyNumber < GROUP_PARTY_MIN,
                          nameValid:
                              trimmedName.length >= GROUP_NAME_MIN &&
                              trimmedName.length <= GROUP_NAME_MAX
                      }
                    : null
            });
            setError(null);
            // Render the messages before focusing so they are read with the field.
            flushSync(() => setFieldErrors(errors));
            const firstInvalid = RESERVATION_FIELDS.find((field) => errors[field]);
            if (firstInvalid || normalizedPhone === null) {
                if (firstInvalid)
                    document.getElementById(reservationFieldId(firstInvalid))?.focus();
                return;
            }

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
                            <ReservationFormFields
                                locale={locale}
                                kinds={kinds}
                                kind={kind}
                                date={date}
                                range={range}
                                time={time}
                                partySize={partySize}
                                validPartySize={partyValid ? partyNumber : 0}
                                phone={phone}
                                note={note}
                                availability={availability}
                                errors={fieldErrors}
                                groupEnabled={groupEnabled}
                                birthdayBenefit={birthdayBenefit}
                                isGroup={isGroup}
                                groupName={groupName}
                                isBirthday={isBirthday}
                                onKindChange={setKind}
                                onDateChange={(value) => {
                                    setDate(value);
                                    clearFieldError('date');
                                }}
                                onTimeChange={(value) => {
                                    setTime(value);
                                    clearFieldError('time');
                                }}
                                onPartySizeChange={(value) => {
                                    setPartySize(value);
                                    clearFieldError('partySize');
                                }}
                                onPhoneChange={(value) => {
                                    setPhone(value);
                                    clearFieldError('phone');
                                }}
                                onNoteChange={setNote}
                                onGroupChange={(checked) => {
                                    setIsGroup(checked);
                                    clearFieldError('groupName');
                                    clearFieldError('partySize');
                                }}
                                onGroupNameChange={(value) => {
                                    setGroupName(value);
                                    clearFieldError('groupName');
                                }}
                                onBirthdayChange={setIsBirthday}
                            />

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
