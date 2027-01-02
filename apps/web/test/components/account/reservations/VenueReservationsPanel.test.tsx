/**
 * @file VenueReservationsPanel.test.tsx
 * @description The owner's reservation panel (HOS-2275): grouping by arrival time,
 * the pending counter, every action and its request, the guest's email never
 * rendered, the password-sharing warning and the read-only state after a downgrade.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueReservationsPanel } from '@/components/account/reservations/VenueReservationsPanel.client';
import type { OwnerReservation } from '@/lib/venue-reservations/reservation-view';

const api = vi.hoisted(() => ({
    listReservationDay: vi.fn(),
    applyOwnerAction: vi.fn()
}));
const gate = vi.hoisted(() => ({ value: 'open' as 'open' | 'preTrial' | 'plan' }));

vi.mock('@/lib/venue-reservations/reservations-api', () => api);
vi.mock('@/hooks/useListingPlanGate', () => ({
    useListingPlanGate: () => ({ gate: gate.value })
}));
vi.mock('@/components/account/reservations/VenueReservationsPanel.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const GUEST_EMAIL = 'turista.privado@example.com';

function item(overrides: Partial<OwnerReservation> = {}): OwnerReservation {
    return {
        id: 'r-1',
        kind: 'TABLE',
        reservationDate: '2026-12-20',
        reservationTime: '21:00',
        partySize: 4,
        status: 'REQUESTED',
        shortCode: 'ABCD2345',
        contactName: 'Ana Pérez',
        contactPhone: '+5493442123456',
        note: 'Cumpleaños',
        decisionNote: null,
        noShowCount: 0,
        // Defence in depth: even if a payload ever carried the account email, the panel must not paint it.
        ...({ email: GUEST_EMAIL } as object),
        ...overrides
    };
}

function mockDay(
    items: readonly OwnerReservation[],
    pendingCount = 1,
    pendingByDate: readonly { date: string; count: number }[] = pendingCount
        ? [{ date: '2026-12-20', count: pendingCount }]
        : []
) {
    api.listReservationDay.mockResolvedValue({
        ok: true,
        data: { date: '2026-12-20', pendingCount, pendingByDate, items }
    });
}

function renderPanel() {
    return render(
        <VenueReservationsPanel
            venueId="venue-1"
            locale="es"
        />
    );
}

beforeEach(() => {
    gate.value = 'open';
    api.listReservationDay.mockReset();
    api.applyOwnerAction.mockReset();
    api.applyOwnerAction.mockResolvedValue({ ok: true, data: { reservation: item() } });
});
afterEach(() => cleanup());

describe('VenueReservationsPanel: the day view', () => {
    it('groups the day by arrival time and counts the pending requests in a live region', async () => {
        // Arrange
        mockDay(
            [
                item({ id: 'a', reservationTime: '22:00' }),
                item({ id: 'b', reservationTime: '21:00', contactName: 'Beto' }),
                item({
                    id: 'c',
                    reservationTime: '21:00',
                    contactName: 'Carla',
                    status: 'CONFIRMED'
                })
            ],
            2
        );

        // Act
        renderPanel();

        // Assert
        const headings = await screen.findAllByRole('heading', { level: 3 });
        expect(headings.map((heading) => heading.textContent)).toEqual([
            'Llegada 21:00',
            'Llegada 22:00'
        ]);
        const counter = screen.getByTestId('reservations-pending-count');
        expect(counter).toHaveTextContent('2 solicitudes pendientes');
        expect(counter.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
        expect(api.listReservationDay).toHaveBeenCalledWith({
            venueId: 'venue-1',
            date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)
        });
    });

    it('shows the phone grouped for reading and dials the stored one', async () => {
        // Arrange
        mockDay([item({ contactPhone: '+541145678901', contactPhoneDisplay: '+54 11 4567-8901' })]);

        // Act
        renderPanel();

        // Assert
        const link = await screen.findByRole('link', { name: '+54 11 4567-8901' });
        expect(link).toHaveAttribute('href', 'tel:+541145678901');
    });

    it('falls back to the stored phone when the API sends no grouped one', async () => {
        mockDay([item({ contactPhone: '+541145678901' })]);

        renderPanel();

        expect(await screen.findByRole('link', { name: '+541145678901' })).toBeInTheDocument();
    });

    it('counts the pending requests of every upcoming date and opens each one (P-001)', async () => {
        // Arrange: nothing pending on the selected day, three on two other dates
        mockDay([], 0, [
            { date: '2027-01-02', count: 2 },
            { date: '2027-01-05', count: 1 }
        ]);
        renderPanel();

        // Act
        const nav = await screen.findByRole('navigation', {
            name: 'Días con solicitudes pendientes'
        });

        // Assert
        expect(screen.getByTestId('reservations-pending-count')).toHaveTextContent(
            '3 solicitudes pendientes'
        );
        const buttons = within(nav).getAllByRole('button');
        expect(buttons).toHaveLength(2);
        fireEvent.click(buttons[1] as HTMLElement);
        await waitFor(() =>
            expect(api.listReservationDay).toHaveBeenLastCalledWith({
                venueId: 'venue-1',
                date: '2027-01-05'
            })
        );
    });

    it('updates the total after accepting a request (P-001)', async () => {
        mockDay([item()], 1, [{ date: '2027-01-02', count: 2 }]);
        renderPanel();
        await screen.findByRole('button', { name: 'Aceptar' });
        mockDay([], 0, [{ date: '2027-01-02', count: 1 }]);

        fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));

        await waitFor(() =>
            expect(screen.getByTestId('reservations-pending-count')).toHaveTextContent(
                '1 solicitud pendiente'
            )
        );
    });

    it('shows status in words, the code, the phone and the guest note', async () => {
        mockDay([item({ status: 'CONFIRMED' })]);
        renderPanel();

        expect(await screen.findByText('Confirmada')).toBeInTheDocument();
        expect(screen.getByText('Código ABCD2345', { exact: false })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '+5493442123456' })).toHaveAttribute(
            'href',
            'tel:+5493442123456'
        );
        expect(screen.getByText(/Cumpleaños/)).toBeInTheDocument();
    });

    it('NEVER renders the guest email, and says why it is not there', async () => {
        mockDay([item()]);
        const { container } = renderPanel();

        await screen.findByText('Ana Pérez');

        expect(container.innerHTML).not.toContain(GUEST_EMAIL);
        expect(screen.getByText(/no mostramos el correo del cliente/)).toBeInTheDocument();
    });

    it('shows the per-guest no-show counter', async () => {
        mockDay([item({ noShowCount: 2 })]);
        renderPanel();

        expect(await screen.findByText('2 ausencias previas en este local')).toBeInTheDocument();
    });

    it('says the day is empty', async () => {
        mockDay([], 0);
        renderPanel();

        expect(await screen.findByText('No hay reservas para este día.')).toBeInTheDocument();
    });

    it('says the load failed with a retry, never an empty day', async () => {
        api.listReservationDay.mockResolvedValue({
            ok: false,
            error: { status: 500, message: 'x' }
        });
        renderPanel();

        expect(await screen.findByText('No pudimos cargar las reservas')).toBeInTheDocument();
        expect(screen.queryByText('No hay reservas para este día.')).toBeNull();
    });

    it('reads the next day when the owner moves forward', async () => {
        mockDay([]);
        renderPanel();
        await screen.findByText('No hay reservas para este día.');
        const first = api.listReservationDay.mock.calls[0]?.[0].date as string;

        fireEvent.click(screen.getByRole('button', { name: 'Día siguiente' }));

        await waitFor(() => expect(api.listReservationDay).toHaveBeenCalledTimes(2));
        expect(api.listReservationDay.mock.calls[1]?.[0].date > first).toBe(true);
    });
});

describe('VenueReservationsPanel: actions', () => {
    it('offers only accept and reject on a pending request, and accept sends no reason', async () => {
        mockDay([item()]);
        renderPanel();

        fireEvent.click(await screen.findByRole('button', { name: 'Aceptar' }));

        expect(screen.getByRole('button', { name: 'Rechazar' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Cancelar reserva' })).toBeNull();
        await waitFor(() =>
            expect(api.applyOwnerAction).toHaveBeenCalledWith({
                venueId: 'venue-1',
                reservationId: 'r-1',
                action: 'accept',
                note: undefined
            })
        );
    });

    it('rejects with an optional reason typed by the owner', async () => {
        mockDay([item()]);
        renderPanel();

        fireEvent.click(await screen.findByRole('button', { name: 'Rechazar' }));
        fireEvent.change(screen.getByLabelText(/Motivo \(opcional/), {
            target: { value: ' Cerrado por evento ' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar rechazo' }));

        await waitFor(() =>
            expect(api.applyOwnerAction).toHaveBeenCalledWith({
                venueId: 'venue-1',
                reservationId: 'r-1',
                action: 'reject',
                note: 'Cerrado por evento'
            })
        );
    });

    it('rejects without a reason when the owner leaves it empty', async () => {
        mockDay([item()]);
        renderPanel();

        fireEvent.click(await screen.findByRole('button', { name: 'Rechazar' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar rechazo' }));

        await waitFor(() =>
            expect(api.applyOwnerAction).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'reject', note: undefined })
            )
        );
    });

    it('offers check-in, no-show and cancel on a confirmed reservation', async () => {
        mockDay([item({ status: 'CONFIRMED' })], 0);
        renderPanel();

        fireEvent.click(await screen.findByRole('button', { name: 'Marcar ausencia' }));

        expect(screen.getByRole('button', { name: 'Marcar asistencia' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Aceptar' })).toBeNull();
        await waitFor(() =>
            expect(api.applyOwnerAction).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'no-show' })
            )
        );
    });

    it('opens check-in on the reservation day and closes it on a later day with a hint (HOS-3194)', async () => {
        mockDay([item({ status: 'CONFIRMED' })], 0);
        renderPanel();

        const today = await screen.findByRole('button', { name: 'Marcar asistencia' });
        expect(today).toBeEnabled();
        expect(screen.queryByText('La asistencia se marca desde el día de la reserva.')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Día siguiente' }));

        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Marcar asistencia' })).toBeDisabled()
        );
        expect(
            screen.getByText('La asistencia se marca desde el día de la reserva.')
        ).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Marcar ausencia' })).toBeEnabled();
    });

    it.each([
        'REJECTED',
        'EXPIRED',
        'CANCELLED_BY_GUEST',
        'CHECKED_IN',
        'NO_SHOW'
    ] as const)('offers no action on a %s reservation', async (status) => {
        mockDay([item({ status })], 0);
        renderPanel();

        const row = await screen.findByTestId('reservation-r-1');
        expect(within(row).queryAllByRole('button')).toHaveLength(0);
    });

    it('shows the translated reason when the reservation changed under the owner and reloads', async () => {
        mockDay([item()]);
        api.applyOwnerAction.mockResolvedValue({
            ok: false,
            error: {
                status: 409,
                message: 'Conflict',
                code: 'INVALID_TRANSITION',
                details: { reason: 'INVALID_TRANSITION' }
            }
        });
        renderPanel();

        fireEvent.click(await screen.findByRole('button', { name: 'Aceptar' }));

        expect(
            await screen.findByText('Esa reserva ya cambió de estado. Actualizá la lista.')
        ).toBeInTheDocument();
        await waitFor(() => expect(api.listReservationDay).toHaveBeenCalledTimes(2));
    });
});

describe('VenueReservationsPanel: after a downgrade (spec 6.4)', () => {
    it('says new requests are not accepted but keeps the existing reservations actionable', async () => {
        // Arrange
        gate.value = 'plan';
        mockDay([item()]);

        // Act
        renderPanel();

        // Assert
        expect(await screen.findByTestId('reservations-read-only')).toHaveTextContent(
            'no se aceptan pedidos nuevos'
        );
        // The notice does not wait for the reservations: they load on their own.
        expect(await screen.findByRole('button', { name: 'Aceptar' })).not.toBeDisabled();
        expect(screen.getByRole('button', { name: 'Rechazar' })).not.toBeDisabled();
    });

    it('shows no read-only notice while the plan includes reservations', async () => {
        mockDay([item()]);
        renderPanel();

        await screen.findByText('Ana Pérez');
        expect(screen.queryByTestId('reservations-read-only')).toBeNull();
    });
});
