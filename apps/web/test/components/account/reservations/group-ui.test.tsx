/**
 * @file group-ui.test.tsx
 * @description The group surfaces of Mi cuenta and the capacity form (HOS-2277): the
 * organizer's row (names, share with Web Share or copy, close link), the "Grupos a los que
 * me sumé" list with Leave (disabled with its reason when too late), and the
 * `allowsGroups` switch (locked with the upsell when the plan lacks the key).
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupOrganizerPanel } from '@/components/account/reservations/GroupOrganizerPanel';
import { MyGroupMemberships } from '@/components/account/reservations/MyGroupMemberships.client';
import { MyReservationsList } from '@/components/account/reservations/MyReservationsList.client';
import { VenueReservationSettingsForm } from '@/components/account/reservations/VenueReservationSettingsForm.client';
import type { GuestReservation } from '@/lib/venue-reservations/reservation-view';

const groupApi = vi.hoisted(() => ({
    closeGroupLink: vi.fn(),
    leaveGroup: vi.fn(),
    listMyMemberships: vi.fn()
}));
const resApi = vi.hoisted(() => ({
    getReservationSettings: vi.fn(),
    putReservationSettings: vi.fn(),
    listMyReservations: vi.fn(),
    cancelMyReservation: vi.fn()
}));
vi.mock('@/lib/venue-reservations/group-api', () => groupApi);
vi.mock('@/lib/venue-reservations/reservations-api', () => resApi);
vi.mock('@/components/account/reservations/MyReservationsList.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const TOKEN = '0123456789abcdef0123456789abcdef';
const GROUP = {
    name: 'Despedida de Sofi',
    inviteToken: TOKEN,
    linkClosed: false,
    members: [{ displayName: 'Ana' }, { displayName: null }, { displayName: 'Beto' }]
};

beforeEach(() => {
    for (const fn of [...Object.values(groupApi), ...Object.values(resApi)]) fn.mockReset();
    resApi.getReservationSettings.mockResolvedValue({
        ok: true,
        data: {
            settings: { venueId: 'v', totalCapacity: 80, isEnabled: true, allowsGroups: true }
        }
    });
    resApi.putReservationSettings.mockResolvedValue({ ok: true, data: { settings: null } });
});
afterEach(() => {
    cleanup();
    Reflect.deleteProperty(navigator, 'share');
});

describe('GroupOrganizerPanel', () => {
    function renderPanel(group = GROUP, onLinkClosed = vi.fn()) {
        render(
            <GroupOrganizerPanel
                locale="es"
                reservationId="r-1"
                group={group}
                onLinkClosed={onLinkClosed}
            />
        );
        return onLinkClosed;
    }

    it('lists the member names that are still known, as text', () => {
        renderPanel({ ...GROUP, members: [{ displayName: '<b>Ana</b>' }, { displayName: null }] });
        expect(screen.getByText('<b>Ana</b>')).toBeInTheDocument();
        expect(screen.getByText(/1 persona confirmó/)).toBeInTheDocument();
        expect(document.querySelector('b')).toBeNull();
    });

    it('uses the Web Share API with the language-neutral link when it exists', async () => {
        const share = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'share', { value: share, configurable: true });
        renderPanel();

        fireEvent.click(screen.getByRole('button', { name: 'Compartir link' }));

        await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
        expect(share.mock.calls[0]?.[0].url).toBe(`${window.location.origin}/grupo/${TOKEN}/`);
    });

    it('falls back to copying the link when Web Share does not exist', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        renderPanel();

        fireEvent.click(screen.getByRole('button', { name: 'Compartir link' }));

        expect(await screen.findByText('Copiamos el link.')).toBeInTheDocument();
        expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/grupo/${TOKEN}/`);
    });

    it('closes the link and reports it to the list', async () => {
        groupApi.closeGroupLink.mockResolvedValue({
            ok: true,
            data: { reservationId: 'r-1', closedAt: '2026-12-20T00:00:00Z' }
        });
        const onLinkClosed = renderPanel();

        fireEvent.click(screen.getByRole('button', { name: 'Cerrar link' }));

        await waitFor(() => expect(onLinkClosed).toHaveBeenCalledWith({ reservationId: 'r-1' }));
        expect(groupApi.closeGroupLink).toHaveBeenCalledWith({ reservationId: 'r-1' });
    });

    it('offers no share or close once the link is closed or was never issued', () => {
        renderPanel({ ...GROUP, linkClosed: true, inviteToken: null });
        expect(screen.queryByRole('button', { name: 'Compartir link' })).toBeNull();
        expect(screen.getByText('El link está cerrado.')).toBeInTheDocument();
    });
});

describe('MyReservationsList: group row', () => {
    const reservation: GuestReservation = {
        id: 'r-1',
        venueId: 'v',
        kind: 'TABLE',
        reservationDate: '2099-01-01',
        reservationTime: '21:00',
        partySize: 8,
        status: 'CONFIRMED',
        shortCode: 'ABCD',
        requestedAt: '2026-12-01T00:00:00Z',
        expiresAt: '2026-12-02T00:00:00Z',
        decisionNote: null,
        note: null,
        venueName: 'La Parrilla',
        venueSlug: 'la-parrilla',
        group: GROUP,
        isBirthday: true
    };

    it('shows the group controls and tells the birthday notice, then repaints on close', async () => {
        groupApi.closeGroupLink.mockResolvedValue({
            ok: true,
            data: { reservationId: 'r-1', closedAt: 'x' }
        });
        render(
            <MyReservationsList
                locale="es"
                initialItems={[reservation]}
                loadFailed={false}
            />
        );
        expect(screen.getByText(/Avisaste al local que es un cumpleaños/)).toBeInTheDocument();
        expect(screen.getByText('Ana')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Cerrar link' }));

        expect(await screen.findAllByText('El link está cerrado.')).not.toHaveLength(0);
        expect(screen.queryByRole('button', { name: 'Compartir link' })).toBeNull();
    });

    it('shows no QR anywhere', () => {
        render(
            <MyReservationsList
                locale="es"
                initialItems={[reservation]}
                loadFailed={false}
            />
        );
        expect(document.body.innerHTML).not.toMatch(/qr/i);
    });
});

describe('MyGroupMemberships', () => {
    const membership = (overrides = {}) => ({
        id: 'm-1',
        groupName: 'Cumple de Beto',
        venueName: 'La Parrilla',
        venueSlug: 'la-parrilla',
        date: '2099-01-01',
        time: '22:00:00',
        status: 'CONFIRMED',
        ...overrides
    });

    it('lists the groups and lets the member leave one in time', async () => {
        groupApi.listMyMemberships.mockResolvedValue({ ok: true, data: { items: [membership()] } });
        groupApi.leaveGroup.mockResolvedValue({ ok: true, data: { membership: membership() } });
        render(<MyGroupMemberships locale="es" />);

        fireEvent.click(await screen.findByRole('button', { name: 'Salir del grupo' }));
        // Leaving asks first, in the page (HOS-3194): nothing is sent until the member confirms.
        expect(groupApi.leaveGroup).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByRole('button', { name: 'Sí, salir del grupo' }));

        expect(await screen.findByText('Saliste del grupo.')).toBeInTheDocument();
        expect(groupApi.leaveGroup).toHaveBeenCalledWith({ membershipId: 'm-1' });
    });

    it('keeps the member in the group when the confirmation is cancelled', async () => {
        groupApi.listMyMemberships.mockResolvedValue({ ok: true, data: { items: [membership()] } });
        render(<MyGroupMemberships locale="es" />);

        fireEvent.click(await screen.findByRole('button', { name: 'Salir del grupo' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));

        await waitFor(() =>
            expect(screen.queryByRole('button', { name: 'Sí, salir del grupo' })).toBeNull()
        );
        expect(groupApi.leaveGroup).not.toHaveBeenCalled();
    });

    it('disables Leave with its reason when the arrival is under 2 hours away', async () => {
        const soon = new Date(Date.now() + 3_600_000);
        const date = new Date(soon.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
        const time = new Date(soon.getTime() - 3 * 3_600_000).toISOString().slice(11, 16);
        groupApi.listMyMemberships.mockResolvedValue({
            ok: true,
            data: { items: [membership({ date, time })] }
        });
        render(<MyGroupMemberships locale="es" />);

        expect(await screen.findByRole('button', { name: 'Salir del grupo' })).toBeDisabled();
        expect(screen.getByText(/faltan menos de 2 horas/)).toBeInTheDocument();
    });

    it('offers no Leave for a membership that is not confirmed anymore', async () => {
        groupApi.listMyMemberships.mockResolvedValue({
            ok: true,
            data: { items: [membership({ status: 'CANCELLED_BY_VENUE' })] }
        });
        render(<MyGroupMemberships locale="es" />);

        expect(await screen.findByText('Cancelado por el local')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Salir del grupo' })).toBeNull();
    });

    it('says an empty list and a failed read differently', async () => {
        groupApi.listMyMemberships.mockResolvedValueOnce({ ok: true, data: { items: [] } });
        const { unmount } = render(<MyGroupMemberships locale="es" />);
        expect(
            await screen.findByText('Todavía no te sumaste a ningún grupo.')
        ).toBeInTheDocument();
        unmount();

        groupApi.listMyMemberships.mockResolvedValueOnce({
            ok: false,
            error: { status: 500, message: 'x' }
        });
        render(<MyGroupMemberships locale="es" />);
        expect(await screen.findByText('No pudimos cargar tus grupos')).toBeInTheDocument();
    });
});

describe('VenueReservationSettingsForm: allowsGroups', () => {
    function renderForm(groupsState: 'available' | 'locked', plan: string | null = 'Pro') {
        return render(
            <VenueReservationSettingsForm
                venueId="v"
                locale="es"
                sectionState="available"
                upsellPlanName="Basico"
                panelHref="/panel/"
                groupsState={groupsState}
                groupsUpsellPlanName={plan}
            />
        );
    }

    it('saves the switch with the capacity when the plan allows groups', async () => {
        renderForm('available');
        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));
        const toggle = screen.getByRole('switch', { name: 'Aceptar reservas de grupo' });
        expect(toggle).toHaveAttribute('aria-checked', 'true');
        fireEvent.click(toggle);

        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(resApi.putReservationSettings).toHaveBeenCalledTimes(1));
        expect(resApi.putReservationSettings.mock.calls[0]?.[0]).toMatchObject({
            totalCapacity: 80,
            allowsGroups: false
        });
    });

    it('shows the switch locked with the upsell and sends no allowsGroups when it is off', async () => {
        resApi.getReservationSettings.mockResolvedValue({
            ok: true,
            data: {
                settings: { venueId: 'v', totalCapacity: 80, isEnabled: true, allowsGroups: false }
            }
        });
        renderForm('locked');
        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));

        expect(screen.getByRole('switch', { name: 'Aceptar reservas de grupo' })).toBeDisabled();
        expect(screen.getByText(/desde el plan Pro/)).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText(/Aforo por noche/), { target: { value: '90' } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() => expect(resApi.putReservationSettings).toHaveBeenCalledTimes(1));
        expect(resApi.putReservationSettings.mock.calls[0]?.[0]).not.toHaveProperty('allowsGroups');
    });

    it('lets a downgraded venue turn groups OFF (and keeps the switch usable for that)', async () => {
        renderForm('locked');
        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));
        const toggle = screen.getByRole('switch', { name: 'Aceptar reservas de grupo' });
        expect(toggle).toBeEnabled();
        fireEvent.click(toggle);
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() => expect(resApi.putReservationSettings).toHaveBeenCalledTimes(1));
        expect(resApi.putReservationSettings.mock.calls[0]?.[0].allowsGroups).toBe(false);
    });
});
