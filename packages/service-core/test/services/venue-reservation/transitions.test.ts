/**
 * Table-driven test of the venue reservation state machine (HOS-2275).
 *
 * The full action x status matrix is written out, so adding a state or an
 * action without deciding every cell makes this fail.
 */
import { VenueReservationStatusEnum as S } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    canApplyVenueReservationAction,
    VENUE_RESERVATION_ACTIONS,
    VENUE_RESERVATION_TRANSITIONS,
    type VenueReservationAction
} from '../../../src/services/venue-reservation/transitions';

const ALL_STATUSES = Object.values(S);

/** The statuses each action may start from. Everything else must be refused. */
const ALLOWED_FROM: Record<VenueReservationAction, readonly S[]> = {
    ACCEPT: [S.REQUESTED],
    REJECT: [S.REQUESTED],
    EXPIRE: [S.REQUESTED],
    CANCEL_BY_GUEST: [S.REQUESTED, S.CONFIRMED],
    CANCEL_BY_VENUE: [S.REQUESTED, S.CONFIRMED],
    CHECK_IN: [S.CONFIRMED],
    MARK_NO_SHOW: [S.CONFIRMED]
};

const TARGET: Record<VenueReservationAction, S> = {
    ACCEPT: S.CONFIRMED,
    REJECT: S.REJECTED,
    EXPIRE: S.EXPIRED,
    CANCEL_BY_GUEST: S.CANCELLED_BY_GUEST,
    CANCEL_BY_VENUE: S.CANCELLED_BY_VENUE,
    CHECK_IN: S.CHECKED_IN,
    MARK_NO_SHOW: S.NO_SHOW
};

const TERMINAL: readonly S[] = [
    S.REJECTED,
    S.EXPIRED,
    S.CANCELLED_BY_GUEST,
    S.CANCELLED_BY_VENUE,
    S.CHECKED_IN,
    S.NO_SHOW
];

const matrix = VENUE_RESERVATION_ACTIONS.flatMap((action) =>
    ALL_STATUSES.map((status) => ({
        action,
        status,
        allowed: ALLOWED_FROM[action].includes(status)
    }))
);

describe('venue reservation transition table', () => {
    it('covers every action and every status', () => {
        expect(matrix).toHaveLength(7 * 8);
    });

    it.each(matrix)('$action from $status is allowed=$allowed', ({ action, status, allowed }) => {
        // Act
        const result = canApplyVenueReservationAction({ action, status });

        // Assert
        expect(result).toBe(allowed);
    });

    it.each(VENUE_RESERVATION_ACTIONS)('%s ends in its declared status', (action) => {
        expect(VENUE_RESERVATION_TRANSITIONS[action].to).toBe(TARGET[action]);
    });

    it.each(TERMINAL)('terminal status %s never moves again', (status) => {
        for (const action of VENUE_RESERVATION_ACTIONS) {
            expect(canApplyVenueReservationAction({ action, status })).toBe(false);
        }
    });
});
