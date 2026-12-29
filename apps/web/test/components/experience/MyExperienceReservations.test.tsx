/** The traveller's departure reservations in Mi cuenta (HOS-1040). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyExperienceReservations } from '@/components/account/reservations/MyExperienceReservations.client';

const api = vi.hoisted(() => ({ listMine: vi.fn(), cancelMine: vi.fn() }));
vi.mock('@/lib/api/experience-reservations', () => ({ experienceReservationsApi: api }));

const item = {
    id: 'r1',
    experience: { name: 'Kayak al amanecer', slug: 'kayak' },
    startsAt: '2099-01-01T12:00:00Z',
    partySize: 2,
    shortCode: 'AB12',
    status: 'CONFIRMED' as const,
    decisionNote: null,
    canCancel: true
};

function renderList() {
    render(
        <MyExperienceReservations
            locale="es"
            initialItems={[item] as never}
            loadFailed={false}
        />
    );
}

beforeEach(() => {
    api.listMine.mockReset();
    api.cancelMine.mockReset();
});
afterEach(cleanup);

describe('MyExperienceReservations', () => {
    it('lists a reservation with its code and state', () => {
        renderList();

        expect(screen.getByText('Kayak al amanecer')).toBeInTheDocument();
        expect(screen.getByText(/AB12/)).toBeInTheDocument();
        expect(screen.getByText('Confirmada')).toBeInTheDocument();
    });

    it('gives the focus back to «Cancelar» on «Conservar»', () => {
        renderList();
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar reserva' }));

        fireEvent.click(screen.getByRole('button', { name: 'Conservar' }));

        expect(screen.getByRole('button', { name: 'Cancelar reserva' })).toHaveFocus();
    });

    it('cancels after a second, focused confirmation', async () => {
        api.cancelMine.mockResolvedValue({
            ok: true,
            data: { reservation: { ...item, status: 'CANCELLED_BY_GUEST', canCancel: false } }
        });
        renderList();

        fireEvent.click(screen.getByRole('button', { name: 'Cancelar reserva' }));
        const confirm = screen.getByRole('button', { name: 'Sí, cancelar' });
        expect(confirm).toHaveFocus();
        fireEvent.click(confirm);

        expect(await screen.findByText('Cancelamos tu reserva.')).toBeInTheDocument();
        expect(screen.getByText('Cancelada por el viajero')).toBeInTheDocument();
        expect(api.cancelMine).toHaveBeenCalledWith({ id: 'r1' });
    });
});
