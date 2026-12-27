/**
 * @file VenueReservationSettingsForm.test.tsx
 * @description The capacity form of the venue editor (HOS-2275): it loads the stored
 * number, validates it, saves it, and is replaced by the standard upsell when the plan
 * lacks the entitlement (either known up front or learnt from a 403).
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    __resetEditorAutoSave,
    getEditorAutoSave
} from '@/components/account/editor-shell/editor-auto-save-signal';
import { VenueReservationSettingsForm } from '@/components/account/reservations/VenueReservationSettingsForm.client';
import { __resetLeaveWarningRegistry } from '@/lib/forms/leave-warning-registry';

const api = vi.hoisted(() => ({
    getReservationSettings: vi.fn(),
    putReservationSettings: vi.fn()
}));
vi.mock('@/lib/venue-reservations/reservations-api', () => api);

const PANEL = '/es/mi-cuenta/comercio/venue/venue-1/reservas/';

function renderForm(
    sectionState: 'available' | 'locked' = 'available',
    plan: string | null = 'Pro'
) {
    return render(
        <VenueReservationSettingsForm
            venueId="venue-1"
            locale="es"
            sectionState={sectionState}
            upsellPlanName={plan}
            panelHref={PANEL}
        />
    );
}

beforeEach(() => {
    api.getReservationSettings.mockReset();
    api.putReservationSettings.mockReset();
    api.getReservationSettings.mockResolvedValue({
        ok: true,
        data: { settings: { venueId: 'venue-1', totalCapacity: 80, isEnabled: true } }
    });
    api.putReservationSettings.mockResolvedValue({ ok: true, data: { settings: null } });
});
afterEach(() => {
    cleanup();
    __resetEditorAutoSave();
    __resetLeaveWarningRegistry();
});

describe('VenueReservationSettingsForm', () => {
    it('reads the stored settings exactly once (no refetch loop on re-render)', async () => {
        renderForm();
        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));

        for (let tick = 0; tick < 5; tick++) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
        }

        expect(api.getReservationSettings).toHaveBeenCalledTimes(1);
    });

    it('loads the stored capacity', async () => {
        renderForm();

        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));
        expect(screen.getByRole('link', { name: 'Ver las reservas recibidas' })).toHaveAttribute(
            'href',
            PANEL
        );
    });

    it('saves the capacity and the switch from the editor save bar', async () => {
        renderForm();
        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));

        fireEvent.change(screen.getByLabelText(/Aforo por noche/), { target: { value: '120' } });
        fireEvent.click(screen.getByRole('switch', { name: 'Recibir solicitudes de reserva' }));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() =>
            expect(api.putReservationSettings).toHaveBeenCalledWith({
                venueId: 'venue-1',
                totalCapacity: 120,
                isEnabled: false
            })
        );
        await waitFor(() => expect(getEditorAutoSave().status).not.toBe('dirty'));
    });

    it('marks the editor as unsaved while the form differs from what is stored (P-055)', async () => {
        renderForm();
        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));
        expect(getEditorAutoSave().status).toBe('clean');

        fireEvent.change(screen.getByLabelText(/Aforo por noche/), { target: { value: '120' } });
        expect(getEditorAutoSave().status).toBe('dirty');

        fireEvent.change(screen.getByLabelText(/Aforo por noche/), { target: { value: '80' } });
        expect(getEditorAutoSave().status).toBe('clean');
    });

    it.each([
        '0',
        '5001',
        '12.5',
        ''
    ])('refuses capacity "%s" without calling the API', async (value) => {
        renderForm();
        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));

        fireEvent.change(screen.getByLabelText(/Aforo por noche/), { target: { value } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        expect(await screen.findByText(/número entero entre 1 y 5000/)).toBeInTheDocument();
        expect(api.putReservationSettings).not.toHaveBeenCalled();
    });

    it('replaces the form with the standard upsell naming the plan when the entitlement is missing', () => {
        renderForm('locked', 'Pro');

        expect(screen.getByTestId('reservations-settings-locked')).toBeInTheDocument();
        expect(
            screen.getByText('Las reservas están disponibles desde el plan Pro.')
        ).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull();
        expect(
            screen.getByRole('link', { name: 'Ver las reservas recibidas' })
        ).toBeInTheDocument();
    });

    it('says no plan includes it yet when the catalog has none', () => {
        renderForm('locked', null);

        expect(
            screen.getByText('Las reservas todavía no están incluidas en ningún plan.')
        ).toBeInTheDocument();
    });

    it('turns into the upsell when the API answers 403 ENTITLEMENT_REQUIRED', async () => {
        api.putReservationSettings.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'no', code: 'ENTITLEMENT_REQUIRED' }
        });
        renderForm();
        await waitFor(() => expect(screen.getByLabelText(/Aforo por noche/)).toHaveValue(80));

        fireEvent.change(screen.getByLabelText(/Aforo por noche/), { target: { value: '90' } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        expect(await screen.findByTestId('reservations-settings-locked')).toBeInTheDocument();
    });

    it('says it could not load the settings', async () => {
        api.getReservationSettings.mockResolvedValue({
            ok: false,
            error: { status: 500, message: 'x' }
        });
        renderForm();

        expect(await screen.findByText('No pudimos cargar la configuración.')).toBeInTheDocument();
    });
});
