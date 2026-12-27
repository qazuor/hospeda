/**
 * @file MyReservationsList.test.tsx
 * @description "Mis reservas" (HOS-2275): status in words, the short code, the venue,
 * the 2 hour cancel cutoff and what the list does when the API refuses a late cancel.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyReservationsList } from '@/components/account/reservations/MyReservationsList.client';
import type { GuestReservation } from '@/lib/venue-reservations/reservation-view';

const api = vi.hoisted(() => ({
    cancelMyReservation: vi.fn(),
    listMyReservations: vi.fn()
}));
vi.mock('@/lib/venue-reservations/reservations-api', () => api);
vi.mock('@/components/account/reservations/MyReservationsList.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const HOUR = 3_600_000;

/** A reservation arriving `hoursFromNow` hours from now (Buenos Aires date and time). */
function reservation(
    overrides: Partial<GuestReservation> & { readonly hoursFromNow?: number } = {}
): GuestReservation {
    const { hoursFromNow = 30, ...rest } = overrides;
    const local = new Date(Date.now() + hoursFromNow * HOUR - 3 * HOUR).toISOString();
    return {
        id: 'r-1',
        venueId: 'v-1',
        kind: 'TABLE',
        reservationDate: local.slice(0, 10),
        reservationTime: local.slice(11, 16),
        partySize: 4,
        status: 'CONFIRMED',
        shortCode: 'ABCD2345',
        requestedAt: new Date().toISOString(),
        expiresAt: new Date().toISOString(),
        decisionNote: null,
        note: null,
        venueName: 'La Parrilla',
        venueSlug: 'la-parrilla',
        ...rest
    };
}

function renderList(items: readonly GuestReservation[], loadFailed = false) {
    return render(
        <MyReservationsList
            locale="es"
            initialItems={items}
            loadFailed={loadFailed}
        />
    );
}

beforeEach(() => {
    api.cancelMyReservation.mockReset();
    api.listMyReservations.mockReset();
});
afterEach(() => cleanup());

describe('MyReservationsList: what a row says', () => {
    it('shows the venue, the status in words, the people and the short code', () => {
        renderList([reservation()]);

        expect(screen.getByRole('link', { name: 'La Parrilla' })).toHaveAttribute(
            'href',
            '/es/comer-y-salir/la-parrilla/'
        );
        expect(screen.getByText('Confirmada')).toBeInTheDocument();
        expect(screen.getByText('4 personas')).toBeInTheDocument();
        expect(screen.getByText('Código ABCD2345')).toBeInTheDocument();
    });

    it.each([
        ['REQUESTED', 'Pendiente'],
        ['REJECTED', 'Rechazada'],
        ['EXPIRED', 'Vencida sin respuesta'],
        ['CANCELLED_BY_GUEST', 'Cancelada por el cliente'],
        ['CANCELLED_BY_VENUE', 'Cancelada por el local'],
        ['CHECKED_IN', 'Asistió'],
        ['NO_SHOW', 'No se presentó']
    ] as const)('says %s as «%s»', (status, word) => {
        renderList([reservation({ status })]);
        expect(screen.getByText(word)).toBeInTheDocument();
    });

    it('tells a pending request that the venue answers within 24 hours and shows the venue reason', () => {
        renderList([
            reservation({ id: 'a', status: 'REQUESTED' }),
            reservation({ id: 'b', status: 'REJECTED', decisionNote: 'Cerramos por evento' })
        ]);

        expect(screen.getByText(/El local te responde en hasta 24 horas/)).toBeInTheDocument();
        expect(screen.getByText(/Motivo del local: Cerramos por evento/)).toBeInTheDocument();
    });

    it('says there are none, with a way to start, when the list is empty', () => {
        renderList([]);

        expect(screen.getByText('Todavía no hiciste reservas.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver comer y salir' })).toBeInTheDocument();
    });

    it('says the load failed, never an empty list', () => {
        renderList([], true);

        expect(screen.getByText('No pudimos cargar tus reservas')).toBeInTheDocument();
        expect(screen.queryByText('Todavía no hiciste reservas.')).toBeNull();
    });
});

describe('MyReservationsList: the 2 hour cancel cutoff', () => {
    it('offers cancel while there is more than 2 hours left', () => {
        renderList([reservation({ hoursFromNow: 30 })]);
        expect(screen.getByRole('button', { name: 'Cancelar reserva' })).toBeInTheDocument();
    });

    it('hides cancel inside the last 2 hours and says why', () => {
        renderList([reservation({ hoursFromNow: 1 })]);

        expect(screen.queryByRole('button', { name: 'Cancelar reserva' })).toBeNull();
        expect(screen.getByText(/Ya no se puede cancelar desde acá/)).toBeInTheDocument();
    });

    it('never offers cancel for a closed reservation', () => {
        renderList([reservation({ status: 'REJECTED', hoursFromNow: 30 })]);
        expect(screen.queryByRole('button', { name: 'Cancelar reserva' })).toBeNull();
    });

    it('closes the control and explains it when the API answers TOO_LATE_TO_CANCEL', async () => {
        // Arrange: the clock said there was time, the API (the authority) disagrees.
        api.cancelMyReservation.mockResolvedValue({
            ok: false,
            error: {
                status: 409,
                message: 'Conflict',
                code: 'TOO_LATE_TO_CANCEL',
                details: { reason: 'TOO_LATE_TO_CANCEL' }
            }
        });
        renderList([reservation({ hoursFromNow: 30 })]);

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar reserva' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar cancelación' }));

        // Assert: wait for the explanation. «Cancelar reserva» is already gone while the
        // confirmation is open, so its absence does not prove that the answer arrived.
        expect(
            (await screen.findAllByText(/Ya no se puede cancelar desde acá/)).length
        ).toBeGreaterThan(0);
        expect(screen.queryByRole('button', { name: 'Cancelar reserva' })).toBeNull();
        expect(screen.getByText('Confirmada')).toBeInTheDocument();
    });
});

describe('MyReservationsList: cancelling', () => {
    it('asks for confirmation, then shows the cancelled status and announces it', async () => {
        // Arrange
        const current = reservation({ hoursFromNow: 30 });
        api.cancelMyReservation.mockResolvedValue({
            ok: true,
            data: { reservation: { ...current, status: 'CANCELLED_BY_GUEST' } }
        });
        renderList([current]);

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar reserva' }));
        expect(api.cancelMyReservation).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar cancelación' }));

        // Assert
        expect(await screen.findByText('Cancelada por el cliente')).toBeInTheDocument();
        expect(api.cancelMyReservation).toHaveBeenCalledWith({ id: 'r-1' });
        const live = screen.getByText('Cancelamos tu reserva.').closest('[aria-live]');
        expect(live).toHaveAttribute('aria-live', 'polite');
    });

    it('lets the guest keep the reservation instead', () => {
        renderList([reservation({ hoursFromNow: 30 })]);

        fireEvent.click(screen.getByRole('button', { name: 'Cancelar reserva' }));
        fireEvent.click(screen.getByRole('button', { name: 'Mantener' }));

        expect(screen.getByRole('button', { name: 'Cancelar reserva' })).toBeInTheDocument();
        expect(api.cancelMyReservation).not.toHaveBeenCalled();
    });

    it('shows the translated message of any other refusal and keeps the row open', async () => {
        api.cancelMyReservation.mockResolvedValue({
            ok: false,
            error: { status: 500, message: 'boom', code: 'INTERNAL_ERROR' }
        });
        renderList([reservation({ hoursFromNow: 30 })]);

        fireEvent.click(screen.getByRole('button', { name: 'Cancelar reserva' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar cancelación' }));

        const region = await screen.findByRole('status');
        await waitFor(() => expect(within(region).getByRole('alert')).toBeInTheDocument());
        expect(screen.getByText('Confirmada')).toBeInTheDocument();
    });
});
