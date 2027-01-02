import type { VenueReservation } from '@repo/schemas';
import { VenueReservationOwnerViewSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    projectGuestView,
    projectOwnerView
} from '../../../src/services/venue-reservation/venue-reservation.projections';

const row = (contactPhone: string | null) =>
    ({
        id: '11000000-0000-4000-8000-000000000001',
        venueId: '12000000-0000-4000-8000-000000000001',
        kind: 'TABLE',
        reservationDate: '2026-12-26',
        reservationTime: '21:00:00',
        partySize: 4,
        status: 'REQUESTED',
        shortCode: 'ABCD1234',
        requestedAt: new Date('2026-12-20T15:00:00Z'),
        expiresAt: new Date('2026-12-21T15:00:00Z'),
        decisionNote: null,
        decidedAt: null,
        cancelledAt: null,
        contactName: 'Lucía',
        contactPhone,
        note: null,
        checkedInAt: null,
        groupName: null,
        isBirthday: false,
        birthdayBenefitSnapshot: null
    }) as unknown as VenueReservation;

describe('projectOwnerView: phone', () => {
    it('adds the phone grouped for reading and keeps the stored one', () => {
        // Act
        const view = projectOwnerView({ row: row('+541145678901'), noShowCount: 0 });

        // Assert
        expect(view.contactPhone).toBe('+541145678901');
        expect(view.contactPhoneDisplay).toBe('+54 11 4567-8901');
        // The response schema must not strip the field on its way out.
        expect(VenueReservationOwnerViewSchema.parse(view).contactPhoneDisplay).toBe(
            '+54 11 4567-8901'
        );
    });

    it('leaves a number it cannot group as stored', () => {
        const view = projectOwnerView({ row: row('+15551234567'), noShowCount: 0 });

        expect(view.contactPhoneDisplay).toBe('+15551234567');
    });

    it('answers null once the contact data was anonymized', () => {
        const view = projectOwnerView({ row: row(null), noShowCount: 0 });

        expect(view.contactPhone).toBeNull();
        expect(view.contactPhoneDisplay).toBeNull();
    });

    it('does not add the field to the guest view', () => {
        const view = projectGuestView({ row: row('+541145678901'), venue: null });

        expect(view).not.toHaveProperty('contactPhoneDisplay');
    });
});
