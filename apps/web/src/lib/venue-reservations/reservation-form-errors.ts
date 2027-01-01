/**
 * @file reservation-form-errors.ts
 * @description Per-field validation of the venue booking form. Every invalid
 * field is reported at once, so the form can mark each of them.
 */

/** Form fields that can be marked invalid, in the order they appear on screen. */
export const RESERVATION_FIELDS = ['date', 'time', 'partySize', 'groupName', 'phone'] as const;

export type ReservationField = (typeof RESERVATION_FIELDS)[number];

/** Invalid fields mapped to the i18n key of their message. */
export type ReservationFieldErrors = Partial<Record<ReservationField, string>>;

/** DOM id of a booking form control. */
export function reservationFieldId(field: ReservationField): string {
    return `venue-reservation-${field}`;
}

/** Input of {@link getReservationFieldErrors}. */
export interface ReservationFormState {
    readonly dateValid: boolean;
    readonly time: string;
    readonly partyValid: boolean;
    /** The phone already normalized; `null` when it is not usable. */
    readonly phone: string | null;
    /** Present only when the visitor books as a group. */
    readonly group: {
        readonly partyTooSmall: boolean;
        readonly nameValid: boolean;
    } | null;
}

/**
 * Validates the booking form.
 *
 * @param state - See {@link ReservationFormState}.
 * @returns The message key of every invalid field; empty when the form is valid.
 */
export function getReservationFieldErrors({
    dateValid,
    time,
    partyValid,
    phone,
    group
}: ReservationFormState): ReservationFieldErrors {
    const errors: ReservationFieldErrors = {};
    if (!dateValid) errors.date = 'venue.reservations.errors.dateInvalid';
    if (time === '') errors.time = 'venue.reservations.errors.timeRequired';
    if (!partyValid) errors.partySize = 'venue.reservations.errors.partySizeInvalid';
    else if (group?.partyTooSmall) errors.partySize = 'venue.group.booking.errors.partyTooSmall';
    if (group && !group.nameValid) errors.groupName = 'venue.group.booking.errors.nameInvalid';
    if (phone === null) errors.phone = 'venue.reservations.errors.phoneInvalid';
    return errors;
}
