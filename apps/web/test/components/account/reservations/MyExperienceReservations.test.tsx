/**
 * @file MyExperienceReservations.test.tsx
 * @description Who cancelled a departure reservation, as read by the traveller.
 *
 * Smoke finding (01/01/2027): the traveller's own list said «Cancelada por el
 * viajero» about their own cancellation. It now reads «Cancelada por vos», as the
 * venue reservations already do.
 */

import type { ExperienceReservationGuest } from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MyExperienceReservations } from '@/components/account/reservations/MyExperienceReservations.client';

vi.mock('@/lib/api/experience-reservations', () => ({
    experienceReservationsApi: { listMine: vi.fn(), cancelMine: vi.fn() }
}));

function reservation(
    overrides: Partial<ExperienceReservationGuest> = {}
): ExperienceReservationGuest {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        departureId: '22222222-2222-4222-8222-222222222222',
        shortCode: 'ABC123',
        status: 'CANCELLED_BY_GUEST',
        partySize: 2,
        startsAt: '2027-01-10T13:00:00.000Z',
        requestedAt: '2027-01-01T13:00:00.000Z',
        expiresAt: '2027-01-02T13:00:00.000Z',
        decisionNote: null,
        experience: {
            id: '33333333-3333-4333-8333-333333333333',
            name: 'Kayak al atardecer',
            slug: 'kayak-al-atardecer'
        },
        canCancel: false,
        ...overrides
    };
}

describe('MyExperienceReservations', () => {
    it('tells the traveller that they cancelled their own reservation', () => {
        render(
            <MyExperienceReservations
                locale="es"
                initialItems={[reservation()]}
                loadFailed={false}
            />
        );

        expect(screen.getByText('Cancelada por vos')).toBeInTheDocument();
        expect(screen.queryByText('Cancelada por el viajero')).not.toBeInTheDocument();
    });

    it('still names the provider when the provider cancelled', () => {
        render(
            <MyExperienceReservations
                locale="es"
                initialItems={[reservation({ status: 'CANCELLED_BY_OWNER' })]}
                loadFailed={false}
            />
        );

        expect(screen.getByText('Cancelada por el prestador')).toBeInTheDocument();
    });
});
