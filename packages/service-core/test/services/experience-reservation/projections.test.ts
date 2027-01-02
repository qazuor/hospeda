import type { ExperienceReservationRecord } from '@repo/db';
import { AdminExperienceReservationSchema, ExperienceReservationOwnerSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { toAdminView, toOwnerView } from '../../../src/services/experience-reservation/projections';

const now = new Date('2027-01-10T10:00:00.000Z');
const record = (contactPhone: string | null) =>
    ({
        reservation: {
            id: '14000000-0000-4000-8000-000000000001',
            departureId: '13000000-0000-4000-8000-000000000001',
            shortCode: 'ABCD2345',
            status: 'REQUESTED',
            partySize: 3,
            requestedAt: now,
            expiresAt: now,
            decisionNote: null,
            contactName: 'Ana',
            contactPhone,
            note: null
        },
        startsAt: now
    }) as unknown as ExperienceReservationRecord;

describe('experience reservation views: phone', () => {
    it('gives the owner the phone grouped for reading and the stored one', () => {
        const view = ExperienceReservationOwnerSchema.parse(toOwnerView(record('+541145678901')));

        expect(view.contactPhone).toBe('+541145678901');
        expect(view.contactPhoneDisplay).toBe('+54 11 4567-8901');
    });

    it('answers null when there is no phone', () => {
        expect(toOwnerView(record(null)).contactPhoneDisplay).toBeNull();
    });

    it('never gives staff the phone, in either form', () => {
        const view = toAdminView(record('+541145678901'));

        expect(JSON.stringify(view)).not.toMatch(/4567/);
        expect(Object.keys(AdminExperienceReservationSchema.shape)).not.toContain('contactPhone');
        expect(Object.keys(AdminExperienceReservationSchema.shape)).not.toContain(
            'contactPhoneDisplay'
        );
    });
});
