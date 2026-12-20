/**
 * @file VenueReservationsPanel.group-birthday.test.tsx
 * @description The group row and the birthday badge of the owner's panel (HOS-2277/2278):
 * "name, 7 de 12 confirmados" as ONE row without any member name, the badge with the
 * benefit snapshot and "Pedir DNI", the "Solo cumpleaños" filter and escaping.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueReservationsPanel } from '@/components/account/reservations/VenueReservationsPanel.client';
import type { OwnerReservation } from '@/lib/venue-reservations/reservation-view';

const api = vi.hoisted(() => ({ listReservationDay: vi.fn(), applyOwnerAction: vi.fn() }));
vi.mock('@/lib/venue-reservations/reservations-api', () => api);
vi.mock('@/hooks/useListingPlanGate', () => ({ useListingPlanGate: () => ({ gate: 'open' }) }));
vi.mock('@/components/account/reservations/VenueReservationsPanel.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

function item(overrides: Partial<OwnerReservation> = {}): OwnerReservation {
    return {
        id: 'r-1',
        kind: 'TABLE',
        reservationDate: '2026-12-20',
        reservationTime: '21:00',
        partySize: 12,
        status: 'CONFIRMED',
        shortCode: 'ABCD2345',
        contactName: 'Ana Pérez',
        contactPhone: '+5493442123456',
        note: null,
        decisionNote: null,
        noShowCount: 0,
        group: null,
        isBirthday: false,
        birthday: null,
        ...overrides
    };
}

function mockDay(items: readonly OwnerReservation[]) {
    api.listReservationDay.mockResolvedValue({
        ok: true,
        data: { date: '2026-12-20', pendingCount: 0, items }
    });
}

const renderPanel = () =>
    render(
        <VenueReservationsPanel
            venueId="venue-1"
            locale="es"
        />
    );

beforeEach(() => {
    api.listReservationDay.mockReset();
    api.applyOwnerAction.mockReset();
});
afterEach(() => cleanup());

describe('panel: named group', () => {
    it('shows ONE row with the count and never a member name or id', async () => {
        mockDay([item({ group: { name: 'Despedida de Sofi', confirmed: 7, size: 12 } })]);
        renderPanel();

        expect(
            await screen.findByText('Despedida de Sofi, 7 de 12 confirmados')
        ).toBeInTheDocument();
        expect(screen.getAllByTestId('reservation-group')).toHaveLength(1);
        expect(document.body.textContent).not.toMatch(/member|miembro/i);
    });

    it('renders the group name as text, never as markup', async () => {
        mockDay([item({ group: { name: '<img src=x onerror=alert(1)>', confirmed: 2, size: 4 } })]);
        renderPanel();

        expect(await screen.findByTestId('reservation-group')).toHaveTextContent(
            '<img src=x onerror=alert(1)>, 2 de 4 confirmados'
        );
        expect(document.querySelector('img[src="x"]')).toBeNull();
    });

    it('shows nothing extra for an ordinary reservation', async () => {
        mockDay([item()]);
        renderPanel();
        await screen.findByTestId('reservation-r-1');
        expect(screen.queryByTestId('reservation-badges')).toBeNull();
    });
});

describe('panel: birthday', () => {
    const BIRTHDAY = {
        titleI18n: { es: 'Torta gratis', en: 'Free cake', pt: 'Bolo' },
        descriptionI18n: { es: 'x', en: 'x', pt: 'x' },
        requiresId: true
    };

    it('shows the badge, the benefit promised and "Pedir DNI" when required', async () => {
        mockDay([item({ isBirthday: true, birthday: BIRTHDAY })]);
        renderPanel();

        const badge = await screen.findByTestId('reservation-birthday');
        expect(badge).toHaveTextContent('Cumpleaños');
        expect(badge).toHaveTextContent('Beneficio: Torta gratis');
        expect(badge).toHaveTextContent('Pedir DNI');
    });

    it('does not say "Pedir DNI" when the benefit does not require it', async () => {
        mockDay([item({ isBirthday: true, birthday: { ...BIRTHDAY, requiresId: false } })]);
        renderPanel();
        expect(await screen.findByTestId('reservation-birthday')).not.toHaveTextContent(
            'Pedir DNI'
        );
    });

    it('shows the badge without a benefit when none applied', async () => {
        mockDay([item({ isBirthday: true, birthday: null })]);
        renderPanel();
        const badge = await screen.findByTestId('reservation-birthday');
        expect(badge).toHaveTextContent('Cumpleaños');
        expect(badge).not.toHaveTextContent('Beneficio');
    });

    it('filters the day down to the birthdays and back', async () => {
        mockDay([
            item({ id: 'plain', contactName: 'Sin cumple' }),
            item({ id: 'bday', contactName: 'Con cumple', isBirthday: true, birthday: BIRTHDAY })
        ]);
        renderPanel();
        await screen.findByTestId('reservation-plain');

        fireEvent.click(screen.getByLabelText('Solo cumpleaños'));
        await waitFor(() => expect(screen.queryByTestId('reservation-plain')).toBeNull());
        expect(screen.getByTestId('reservation-bday')).toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Solo cumpleaños'));
        expect(await screen.findByTestId('reservation-plain')).toBeInTheDocument();
    });
});
