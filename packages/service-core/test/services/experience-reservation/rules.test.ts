import { EXPERIENCE_RESERVATION_STATUSES } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    canApplyExperienceReservationAction,
    departureStatusFor,
    EXPERIENCE_RESERVATION_TRANSITIONS,
    type ExperienceReservationAction,
    hasBookingLead,
    isWithinGuestCancel,
    reservationExpiresAt
} from '../../../src/services/experience-reservation/rules';

const now = new Date('2027-01-10T10:00:00.000Z');
const inHours = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

describe('departure reservation rules', () => {
    it('never leaves a terminal state', () => {
        const terminal = EXPERIENCE_RESERVATION_STATUSES.filter(
            (status) => status !== 'REQUESTED' && status !== 'CONFIRMED'
        );
        const actions = Object.keys(
            EXPERIENCE_RESERVATION_TRANSITIONS
        ) as ExperienceReservationAction[];
        for (const status of terminal) {
            for (const action of actions) {
                expect(canApplyExperienceReservationAction({ action, status })).toBe(false);
            }
        }
    });

    it.each([
        [72, 24],
        [10, 9]
    ])('expires a request %i h before the start after %i h', (startHours, expiryHours) => {
        const expiresAt = reservationExpiresAt({ requestedAt: now, startsAt: inHours(startHours) });
        expect(expiresAt).toEqual(inHours(expiryHours));
    });

    it('requires 2 h of lead to request and to cancel', () => {
        expect(hasBookingLead({ now, startsAt: inHours(2) })).toBe(true);
        expect(hasBookingLead({ now, startsAt: inHours(1.9) })).toBe(false);
        expect(isWithinGuestCancel({ now, startsAt: inHours(2) })).toBe(true);
        expect(isWithinGuestCancel({ now, startsAt: inHours(1.9) })).toBe(false);
    });

    it.each([
        [false, false, 8, 7, 'SCHEDULED'],
        [false, false, 8, 8, 'FULL'],
        [false, true, 8, 0, 'FULL'],
        [false, false, null, 40, 'SCHEDULED'],
        [true, true, 8, 8, 'CANCELLED']
    ])('status with cancelled=%s manual=%s capacity=%s confirmed=%i is %s', (cancelled, manuallyFull, capacity, confirmed, expected) => {
        expect(departureStatusFor({ cancelled, manuallyFull, capacity, confirmed })).toBe(expected);
    });
});
