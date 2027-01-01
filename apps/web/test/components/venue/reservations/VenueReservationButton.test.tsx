/**
 * @file VenueReservationButton.test.tsx
 * @description The public "Reservar" island (HOS-2275): the guest and signed-in
 * variants, the availability line (loading, room, no room), the request body, the
 * success state and every refusal the form must say clearly.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueReservationButton } from '@/components/venue/reservations/VenueReservationButton.client';
import { arDateOf } from '@/lib/venue-reservations/reservation-view';

const mockUser = vi.hoisted(() => ({ value: null as { id: string } | null }));
const mockResolved = vi.hoisted(() => ({ value: true }));
const api = vi.hoisted(() => ({
    fetchReservationAvailability: vi.fn(),
    requestReservation: vi.fn()
}));

vi.mock('@/hooks/use-account-permissions', () => ({
    useAccountPermissions: () => ({ user: mockUser.value, isResolved: mockResolved.value })
}));
vi.mock('@/lib/venue-reservations/reservations-api', () => api);
vi.mock('@/components/venue/reservations/VenueReservationButton.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const SIGN_IN = '/es/auth/signin/?returnUrl=%2Fes%2Fcomer-y-salir%2Fla-parrilla%2F';
const DAY = arDateOf({ instant: new Date(Date.now() + 3 * 24 * 3_600_000) });

function renderIsland(kinds: readonly ('TABLE' | 'VIP')[] = ['TABLE']) {
    return render(
        <VenueReservationButton
            venueId="venue-1"
            venueName="La Parrilla"
            locale="es"
            kinds={kinds}
            signInHref={SIGN_IN}
        />
    );
}

function setupDialog() {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
    });
}

function fillForm({ party = '4', phone = '+54 9 3442 123456' } = {}) {
    fireEvent.change(screen.getByLabelText(/^Fecha/), { target: { value: DAY } });
    fireEvent.change(screen.getByLabelText(/^Hora de llegada/), { target: { value: '21:00' } });
    fireEvent.change(screen.getByLabelText(/^Personas/), { target: { value: party } });
    fireEvent.change(screen.getByLabelText(/^Teléfono de contacto/), { target: { value: phone } });
}

function open() {
    fireEvent.click(screen.getByRole('button', { name: 'Reservar' }));
}

beforeEach(() => {
    setupDialog();
    mockUser.value = { id: 'user-1' };
    mockResolved.value = true;
    api.fetchReservationAvailability.mockReset();
    api.requestReservation.mockReset();
    api.fetchReservationAvailability.mockResolvedValue({
        ok: true,
        data: { date: DAY, available: true }
    });
});

afterEach(() => {
    cleanup();
});

describe('VenueReservationButton: who sees what', () => {
    it('does not ask to sign in while the session is still unresolved (P-168)', () => {
        // Arrange
        mockUser.value = null;
        mockResolved.value = false;

        // Act
        renderIsland();

        // Assert
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reservar' })).toBeDisabled();
    });

    it('shows the only kind on offer as fixed text (P-172)', () => {
        // Arrange / Act
        renderIsland(['VIP']);
        fireEvent.click(screen.getByRole('button', { name: 'Reservar' }));

        // Assert
        expect(screen.getByText('VIP', { exact: false })).toBeInTheDocument();
        expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    });

    it('sends a guest to sign in and back, with no button and no form', () => {
        // Arrange
        mockUser.value = null;

        // Act
        renderIsland();

        // Assert
        const link = screen.getByRole('link', { name: 'Iniciá sesión para reservar' });
        expect(link).toHaveAttribute('href', SIGN_IN);
        expect(screen.queryByRole('button', { name: 'Reservar' })).toBeNull();
    });

    it('shows the button to a signed-in visitor and the request notice once opened', () => {
        renderIsland();
        open();

        expect(
            screen.getByText('Es una solicitud. El local te responde en hasta 24 horas.')
        ).toBeInTheDocument();
    });

    it('asks for the kind only when the venue offers both lines', () => {
        renderIsland(['TABLE']);
        open();
        expect(screen.queryByRole('radio', { name: 'VIP' })).toBeNull();
        cleanup();

        renderIsland(['TABLE', 'VIP']);
        open();
        expect(screen.getByRole('radio', { name: 'Mesa' })).toBeChecked();
        expect(screen.getByRole('radio', { name: 'VIP' })).toBeInTheDocument();
    });
});

describe('VenueReservationButton: availability line', () => {
    it('says it is checking, then that there is room, in a polite live region', async () => {
        renderIsland();
        open();
        fillForm();

        expect(screen.getByText('Consultando disponibilidad...')).toBeInTheDocument();
        expect(
            await screen.findByText('Hay lugar esa noche para esa cantidad.')
        ).toBeInTheDocument();
        expect(api.fetchReservationAvailability).toHaveBeenCalledWith({
            venueId: 'venue-1',
            date: DAY,
            partySize: 4
        });
        const live = screen.getByText('Hay lugar esa noche para esa cantidad.');
        expect(live).toHaveAttribute('aria-live', 'polite');
    });

    it('says there is no room and keeps the form usable', async () => {
        api.fetchReservationAvailability.mockResolvedValue({
            ok: true,
            data: { date: DAY, available: false }
        });
        renderIsland();
        open();
        fillForm();

        expect(await screen.findByText(/No hay lugar esa noche/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Enviar solicitud' })).not.toBeDisabled();
    });

    it('does not ask the API while the date is outside the booking window', () => {
        renderIsland();
        open();
        fireEvent.change(screen.getByLabelText(/^Fecha/), { target: { value: '2020-01-01' } });

        expect(api.fetchReservationAvailability).not.toHaveBeenCalled();
    });

    it('says it could not check when the API fails', async () => {
        api.fetchReservationAvailability.mockResolvedValue({
            ok: false,
            error: { status: 500, message: 'x' }
        });
        renderIsland();
        open();
        fillForm();

        expect(
            await screen.findByText(/No pudimos consultar la disponibilidad/)
        ).toBeInTheDocument();
    });
});

describe('VenueReservationButton: sending the request', () => {
    it('sends the party size and the other fields, then shows the code and the 24 hour promise', async () => {
        // Arrange
        api.requestReservation.mockResolvedValue({
            ok: true,
            data: { reservation: { shortCode: 'ABCD2345' } }
        });
        renderIsland(['TABLE', 'VIP']);
        open();
        fireEvent.click(screen.getByRole('radio', { name: 'VIP' }));
        fillForm({ party: '6' });
        fireEvent.change(screen.getByLabelText(/^Nota para el local/), {
            target: { value: ' cumpleaños ' }
        });

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

        // Assert
        await waitFor(() => expect(api.requestReservation).toHaveBeenCalledTimes(1));
        expect(api.requestReservation).toHaveBeenCalledWith({
            input: {
                venueId: 'venue-1',
                kind: 'VIP',
                date: DAY,
                time: '21:00',
                partySize: 6,
                phone: '+5493442123456',
                note: 'cumpleaños'
            }
        });
        expect(await screen.findByText('Solicitud enviada')).toBeInTheDocument();
        expect(screen.getByText('Tu código: ABCD2345')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver mis reservas' })).toHaveAttribute(
            'href',
            '/es/mi-cuenta/reservas/'
        );
    });

    it('refuses a phone without country code without calling the API', () => {
        renderIsland();
        open();
        fillForm({ phone: '3442 123456' });

        fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

        expect(screen.getByRole('alert')).toHaveTextContent('código de país');
        expect(api.requestReservation).not.toHaveBeenCalled();
    });

    it('refuses a missing arrival time', () => {
        renderIsland();
        open();
        fillForm();
        fireEvent.change(screen.getByLabelText(/^Hora de llegada/), { target: { value: '' } });

        fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

        expect(screen.getByRole('alert')).toHaveTextContent('Indicá la hora de llegada.');
        expect(api.requestReservation).not.toHaveBeenCalled();
    });

    it('marks every invalid field at once and focuses the first one (P-388)', () => {
        renderIsland();
        open();

        fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

        const date = screen.getByLabelText(/^Fecha/);
        expect(date).toHaveFocus();
        for (const field of [
            date,
            screen.getByLabelText(/^Hora de llegada/),
            screen.getByLabelText(/^Teléfono de contacto/)
        ]) {
            expect(field).toHaveAttribute('aria-invalid', 'true');
        }
        expect(screen.getByLabelText(/^Personas/)).toHaveAttribute('aria-invalid', 'false');
        expect(screen.getAllByRole('alert')).toHaveLength(3);
        expect(api.requestReservation).not.toHaveBeenCalled();
    });

    it('sends an unauthenticated 401 answer to the sign-in page', async () => {
        // Arrange
        const assign = vi.fn();
        const originalLocation = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: { ...originalLocation, assign }
        });
        api.requestReservation.mockResolvedValue({
            ok: false,
            error: { status: 401, message: 'Unauthorized', code: 'UNAUTHORIZED' }
        });
        renderIsland();
        open();
        fillForm();

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

        // Assert
        await waitFor(() => expect(assign).toHaveBeenCalledWith(SIGN_IN));
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: originalLocation
        });
    });

    it('says clearly that the email must be verified', async () => {
        api.requestReservation.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'no', code: 'EMAIL_NOT_VERIFIED' }
        });
        renderIsland();
        open();
        fillForm();

        fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Verificá tu correo');
    });

    it('translates the stable reason of a 409 (room taken meanwhile)', async () => {
        api.requestReservation.mockResolvedValue({
            ok: false,
            error: {
                status: 409,
                message: 'Conflict',
                code: 'NO_AVAILABILITY',
                details: { reason: 'NO_AVAILABILITY' }
            }
        });
        renderIsland();
        open();
        fillForm();

        fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Ya no hay lugar esa noche para esa cantidad de personas.'
        );
    });

    it('disables the submit button while the request is in flight', async () => {
        let resolve: (value: unknown) => void = () => undefined;
        api.requestReservation.mockReturnValue(new Promise((r) => (resolve = r)));
        renderIsland();
        open();
        fillForm();

        fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

        expect(await screen.findByRole('button', { name: 'Enviando...' })).toBeDisabled();
        resolve({ ok: true, data: { reservation: { shortCode: 'ZZZZ2222' } } });
        expect(await screen.findByText('Solicitud enviada')).toBeInTheDocument();
    });
});
