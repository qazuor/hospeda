/** The owner's reservations panel (HOS-1040). */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceReservationsPanel } from '@/components/experience/ExperienceReservationsPanel.client';

const api = vi.hoisted(() => ({ listForOwner: vi.fn(), decide: vi.fn() }));
vi.mock('@/lib/api/experience-reservations', () => ({ experienceReservationsApi: api }));

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    departureId: `dep-${id}`,
    startsAt: '2099-01-01T12:00:00Z',
    status: 'REQUESTED',
    contactName: id,
    contactPhone: null,
    partySize: 2,
    shortCode: id,
    note: null,
    decisionNote: null,
    ...overrides
});

async function renderPanel(items: readonly unknown[]) {
    api.listForOwner.mockResolvedValue({ ok: true, data: { items } });
    render(
        <ExperienceReservationsPanel
            experienceId="x"
            locale="es"
        />
    );
    await screen.findByText(/nunca su email/);
}
const card = (id: string) => within(screen.getByTestId(`reservation-${id}`));
const click = (id: string, name: string) => fireEvent.click(card(id).getByRole('button', { name }));

beforeEach(() => {
    api.listForOwner.mockReset();
    api.decide.mockReset().mockResolvedValue({ ok: true, data: {} });
});
afterEach(cleanup);

describe('ExperienceReservationsPanel', () => {
    it('offers nothing on a departure that already started', async () => {
        await renderPanel([row('ana', { startsAt: '2020-01-01T12:00:00Z' })]);

        expect(card('ana').queryByRole('button')).not.toBeInTheDocument();
    });

    it('shows the phone grouped for reading and dials the stored one', async () => {
        await renderPanel([
            row('ana', { contactPhone: '+541145678901', contactPhoneDisplay: '+54 11 4567-8901' })
        ]);

        expect(card('ana').getByRole('link', { name: '+54 11 4567-8901' })).toHaveAttribute(
            'href',
            'tel:+541145678901'
        );
    });

    it('confirms a request', async () => {
        await renderPanel([row('ana')]);

        click('ana', 'Confirmar');

        await waitFor(() => expect(api.listForOwner).toHaveBeenCalledTimes(2));
        expect(api.decide).toHaveBeenCalledTimes(1);
        expect(api.decide).toHaveBeenCalledWith({
            experienceId: 'x',
            reservationId: 'ana',
            action: 'accept',
            note: undefined
        });
    });

    it.each([
        ['reject', 'REQUESTED', 'Rechazar', 'Rechazar pedido'],
        ['cancel', 'CONFIRMED', 'Cancelar', 'Cancelar reserva']
    ])('sends %s with the reason typed', async (action, status, open, confirm) => {
        await renderPanel([row('ana', { status })]);

        click('ana', open);
        const reason = card('ana').getByRole('textbox');
        expect(reason).toHaveFocus();
        fireEvent.change(reason, { target: { value: 'Llueve' } });
        click('ana', confirm);

        await waitFor(() => expect(api.listForOwner).toHaveBeenCalledTimes(2));
        expect(api.decide).toHaveBeenCalledTimes(1);
        expect(api.decide).toHaveBeenCalledWith({
            experienceId: 'x',
            reservationId: 'ana',
            action,
            note: 'Llueve'
        });
    });

    it('never carries a reason from one traveller to another', async () => {
        await renderPanel([row('ana'), row('beto')]);
        click('ana', 'Rechazar');
        fireEvent.change(card('ana').getByRole('textbox'), { target: { value: 'Para Ana' } });
        click('ana', 'Volver');

        click('beto', 'Rechazar');
        expect(card('beto').getByRole('textbox')).toHaveValue('');

        // Also when the box jumps to another row without «Volver».
        fireEvent.change(card('beto').getByRole('textbox'), { target: { value: 'Para Beto' } });
        click('ana', 'Rechazar');
        expect(card('ana').getByRole('textbox')).toHaveValue('');
    });

    it('gives the focus back to the button that opened the box', async () => {
        await renderPanel([row('ana')]);
        click('ana', 'Rechazar');

        click('ana', 'Volver');

        expect(card('ana').getByRole('button', { name: 'Rechazar' })).toHaveFocus();
    });

    it('focuses the row when the opener is gone because the departure started', async () => {
        await renderPanel([row('ana')]);
        click('ana', 'Rechazar');
        const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2100-01-01T12:00:00Z'));

        click('ana', 'Volver');

        expect(card('ana').queryByRole('button')).not.toBeInTheDocument();
        expect(screen.getByTestId('reservation-ana')).toHaveFocus();
        clock.mockRestore();
    });

    it('explains a departure that started meanwhile', async () => {
        api.decide.mockResolvedValue({
            ok: false,
            error: { status: 409, message: 'raw', reason: 'DEPARTURE_STARTED' }
        });
        await renderPanel([row('ana')]);

        click('ana', 'Confirmar');

        expect(await screen.findByText(/Esa salida ya pasó/)).toBeInTheDocument();
    });
});
