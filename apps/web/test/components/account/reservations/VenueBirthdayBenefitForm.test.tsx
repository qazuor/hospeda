/**
 * @file VenueBirthdayBenefitForm.test.tsx
 * @description The birthday benefit editor (HOS-2278): it loads the stored benefit,
 * validates before sending, saves, deactivates, and is replaced by the standard upsell
 * when the plan lacks the key (known up front or learnt from a 403).
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueBirthdayBenefitForm } from '@/components/account/reservations/VenueBirthdayBenefitForm.client';

const api = vi.hoisted(() => ({
    getBirthdayBenefit: vi.fn(),
    putBirthdayBenefit: vi.fn(),
    deleteBirthdayBenefit: vi.fn()
}));
vi.mock('@/lib/venue-reservations/group-api', () => api);

const STORED = {
    isActive: true,
    titleI18n: { es: 'Torta gratis', en: '', pt: '' },
    descriptionI18n: { es: 'Para quien cumple', en: '', pt: '' },
    minPartySize: 6,
    requiresId: true,
    validWeekdays: [5, 6]
};

function renderForm(state: 'available' | 'locked' = 'available', plan: string | null = 'Pro') {
    return render(
        <VenueBirthdayBenefitForm
            venueId="venue-1"
            locale="es"
            sectionState={state}
            upsellPlanName={plan}
        />
    );
}

beforeEach(() => {
    api.getBirthdayBenefit.mockReset().mockResolvedValue({ ok: true, data: { benefit: STORED } });
    api.putBirthdayBenefit.mockReset().mockResolvedValue({ ok: true, data: { benefit: STORED } });
    api.deleteBirthdayBenefit.mockReset().mockResolvedValue({ ok: true, data: { benefit: null } });
});
afterEach(() => cleanup());

describe('VenueBirthdayBenefitForm', () => {
    it('reads the stored benefit exactly once (no refetch loop on re-render)', async () => {
        renderForm();
        await waitFor(() => expect(screen.getAllByDisplayValue('Torta gratis').length).toBe(1));

        for (let tick = 0; tick < 5; tick++) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
        }

        expect(api.getBirthdayBenefit).toHaveBeenCalledTimes(1);
    });

    it('loads the stored benefit into the Spanish fields', async () => {
        renderForm();
        await waitFor(() => expect(screen.getAllByDisplayValue('Torta gratis').length).toBe(1));
        expect(screen.getByDisplayValue('6')).toBeInTheDocument();
    });

    it('refuses to send a benefit without a Spanish title and says why', async () => {
        api.getBirthdayBenefit.mockResolvedValue({ ok: true, data: { benefit: null } });
        renderForm();
        await waitFor(() => expect(api.getBirthdayBenefit).toHaveBeenCalled());

        // Any change brings up the save bar.
        const active = () => screen.getAllByRole('switch')[0] as HTMLElement;
        await waitFor(() => expect(active()).toBeEnabled());
        fireEvent.click(active());
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        expect(await screen.findByText('Escribí el título en español.')).toBeInTheDocument();
        expect(screen.getByText('Escribí la descripción en español.')).toBeInTheDocument();
        expect(api.putBirthdayBenefit).not.toHaveBeenCalled();
    });

    it('saves the draft with trimmed texts from the editor save bar', async () => {
        renderForm();
        await waitFor(() => screen.getByDisplayValue('Torta gratis'));
        fireEvent.change(screen.getByDisplayValue('Torta gratis'), {
            target: { value: '  Torta y brindis  ' }
        });

        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(api.putBirthdayBenefit).toHaveBeenCalledTimes(1));
        const call = api.putBirthdayBenefit.mock.calls[0]?.[0];
        expect(call.venueId).toBe('venue-1');
        expect(call.benefit.titleI18n.es).toBe('Torta y brindis');
        expect(call.benefit.validWeekdays).toEqual([5, 6]);
    });

    it('rejects a description over 300 characters in any language', async () => {
        renderForm();
        await waitFor(() => screen.getByDisplayValue('Torta gratis'));
        const areas = screen.getAllByRole('textbox').filter((el) => el.tagName === 'TEXTAREA');
        fireEvent.change(areas[1] as HTMLElement, { target: { value: 'x'.repeat(301) } });

        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        expect(await screen.findByText(/supera el máximo/)).toBeInTheDocument();
        expect(api.putBirthdayBenefit).not.toHaveBeenCalled();
    });

    it('deactivates the benefit through the delete call', async () => {
        renderForm();
        await waitFor(() => screen.getByDisplayValue('Torta gratis'));

        fireEvent.click(screen.getByRole('button', { name: 'Desactivar beneficio' }));

        await waitFor(() =>
            expect(api.deleteBirthdayBenefit).toHaveBeenCalledWith({ venueId: 'venue-1' })
        );
        expect(await screen.findByText(/Ya no se muestra en tu ficha/)).toBeInTheDocument();
    });

    it('shows the upsell, not the form, when the section is locked', () => {
        renderForm('locked', 'Pro');
        expect(screen.getByTestId('birthday-benefit-locked')).toBeInTheDocument();
        expect(screen.getByText(/desde el plan Pro/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
    });

    it('turns into the upsell when the API answers 403 ENTITLEMENT_REQUIRED', async () => {
        api.putBirthdayBenefit.mockResolvedValue({
            ok: false,
            error: { status: 403, code: 'ENTITLEMENT_REQUIRED', message: 'no' }
        });
        renderForm();
        await waitFor(() => screen.getByDisplayValue('Torta gratis'));
        fireEvent.change(screen.getByDisplayValue('Torta gratis'), {
            target: { value: 'Torta' }
        });

        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        expect(await screen.findByTestId('birthday-benefit-locked')).toBeInTheDocument();
    });
});

describe('VenueBirthdayBenefitForm while saving', () => {
    it.each([
        ['succeeds', { ok: true, data: { benefit: null } }],
        ['fails', { ok: false, error: { status: 500, message: 'x' } }]
    ])('locks the fields and «Desactivar» until the save %s', async (_label, response) => {
        let finish: (value: unknown) => void = () => undefined;
        api.putBirthdayBenefit.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        renderForm();
        const title = await screen.findByDisplayValue('Torta gratis');
        fireEvent.change(title, { target: { value: 'Torta' } });

        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        expect(title).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Desactivar beneficio' })).toBeDisabled();

        await act(async () => finish(response));

        expect(title).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Desactivar beneficio' })).toBeEnabled();
    });
});
