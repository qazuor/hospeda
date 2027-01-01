import type {
    AdminAgreementEligibilityResponse,
    AgreementCustomerLookupResponse
} from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CustomerStep } from '@/features/billing-agreements/components/wizard/CustomerStep';
import { createAgreementWizardDraft } from '@/features/billing-agreements/lib/agreement-wizard-draft';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const id = '11111111-1111-4111-8111-111111111111';
const eligibility: AdminAgreementEligibilityResponse = {
    accountLocale: 'es',
    claimed: true,
    hasPartnerProfile: false,
    warnings: [],
    blocking: [],
    currentAgreement: null
};
function open(result: AgreementCustomerLookupResponse, actorId = 'staff') {
    const lookup = vi.fn().mockResolvedValue(result);
    const readEligibility = vi.fn().mockResolvedValue(eligibility);
    const searchUsers = vi.fn().mockResolvedValue([{ value: id, label: 'Personal Name' }]);
    const next = vi.fn();
    const changed = vi.fn();
    function Harness() {
        const [draft, setDraft] = useState(createAgreementWizardDraft);
        return (
            <CustomerStep
                draft={draft}
                actorId={actorId}
                lookup={lookup}
                searchUsers={searchUsers}
                readEligibility={readEligibility}
                onChange={(patch) => {
                    changed(patch);
                    setDraft((value) => ({ ...value, ...patch }));
                }}
                onNext={next}
                onDirty={vi.fn()}
            />
        );
    }
    const view = renderWithProviders(<Harness />);
    return { lookup, readEligibility, searchUsers, next, changed, ...view };
}
async function search(value = 'Guest@Example.com') {
    fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    await waitFor(() =>
        expect(screen.queryByText('Consultando la cuenta…')).not.toBeInTheDocument()
    );
}
describe('customer step', () => {
    it('allows an unclaimed but available account', async () => {
        const ports = open({
            found: true,
            userId: id,
            displayName: 'Guest',
            claimed: false,
            available: true
        });
        ports.readEligibility.mockResolvedValue({ ...eligibility, claimed: false });
        await search();
        fireEvent.click(screen.getByRole('button', { name: 'Usar la cuenta existente' }));
        await waitFor(() =>
            expect(ports.changed).toHaveBeenCalledWith(
                expect.objectContaining({ customer: { kind: 'EXISTING', userId: id } })
            )
        );
    });
    it('does not select a name result if eligibility fails and lets staff retry', async () => {
        const ports = open({ found: false });
        ports.readEligibility.mockRejectedValueOnce(new Error('unavailable'));
        await search('Personal');
        fireEvent.click(screen.getByRole('button', { name: 'Personal Name' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo completar');
        expect(ports.changed).not.toHaveBeenCalledWith(
            expect.objectContaining({ customer: { kind: 'EXISTING', userId: id } })
        );
        fireEvent.click(screen.getByRole('button', { name: 'Personal Name' }));
        await waitFor(() =>
            expect(ports.changed).toHaveBeenCalledWith(
                expect.objectContaining({ customer: { kind: 'EXISTING', userId: id } })
            )
        );
    });
    it('finds the existing account without prefilling its personal name as the trade name', async () => {
        const ports = open({
            found: true,
            userId: id,
            displayName: 'Personal Name',
            claimed: true,
            available: true
        });
        await search();
        fireEvent.click(screen.getByRole('button', { name: 'Usar la cuenta existente' }));
        await waitFor(() => expect(ports.readEligibility).toHaveBeenCalledWith(id));
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('');
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Nombre comercial'), {
            target: { value: 'Business' }
        });
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled()
        );
        await act(async () =>
            fireEvent.submit(
                screen.getByLabelText('Nombre comercial').closest('form') as HTMLFormElement
            )
        );
        expect(ports.next).toHaveBeenCalledOnce();
        expect(ports.changed).toHaveBeenCalledWith(
            expect.objectContaining({ customer: { kind: 'EXISTING', userId: id } })
        );
    });
    it('keeps a new customer local and requires the declaration before continuing', async () => {
        const ports = open({ found: false });
        await search();
        expect(screen.getByText(/No hay una cuenta con ese correo/)).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Nombre comercial'), {
            target: { value: 'Business' }
        });
        fireEvent.change(screen.getByLabelText('Nombre del cliente'), {
            target: { value: 'Guest Name' }
        });
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        fireEvent.click(screen.getByLabelText('El cliente pidió que creemos su cuenta.'));
        await act(async () =>
            fireEvent.submit(
                screen.getByLabelText('Nombre comercial').closest('form') as HTMLFormElement
            )
        );
        expect(ports.changed).toHaveBeenCalledWith(
            expect.objectContaining({
                customer: {
                    kind: 'NEW',
                    email: 'guest@example.com',
                    name: 'Guest Name',
                    customerAsked: true
                }
            })
        );
        ports.unmount();
        expect(ports.lookup).toHaveBeenCalledTimes(1);
        expect(ports.readEligibility).not.toHaveBeenCalled();
    });
    it('labels an unclaimed account and refuses an unavailable one', async () => {
        const ports = open({
            found: true,
            userId: id,
            displayName: 'Guest',
            claimed: false,
            available: false
        });
        await search();
        expect(screen.getByText('El cliente todavía no activó su cuenta.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Usar la cuenta existente' })).toBeDisabled();
        expect(
            screen.getByText('Esta cuenta no está disponible para crear el acuerdo.')
        ).toBeInTheDocument();
        expect(ports.readEligibility).not.toHaveBeenCalled();
    });
    it('refuses the actor as customer', async () => {
        open({ found: true, userId: id, displayName: 'Staff', claimed: true, available: true }, id);
        await search();
        expect(screen.getByRole('button', { name: 'Usar la cuenta existente' })).toBeDisabled();
        expect(
            screen.getByText('No se permite actuar sobre un acuerdo propio.')
        ).toBeInTheDocument();
    });
    it('uses name options and displays eligibility warnings and the current agreement', async () => {
        const ports = open({ found: false });
        ports.readEligibility.mockResolvedValue({
            ...eligibility,
            currentAgreement: {
                agreementId: id,
                status: 'ACTIVE',
                payerStatus: 'CANCEL_SCHEDULED',
                serviceEndsAt: null
            },
            warnings: [
                {
                    reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
                    serviceEndsAt: null,
                    row: {
                        id,
                        kind: 'PERMANENT_GRANT',
                        vertical: 'partner',
                        status: 'ACTIVE',
                        paymentMethod: null
                    }
                }
            ]
        });
        await search('Personal');
        fireEvent.click(screen.getByRole('button', { name: 'Personal Name' }));
        expect(await screen.findByText(/Acuerdo actual:/)).toBeInTheDocument();
        expect(screen.getByText('Grant permanente')).toBeInTheDocument();
        expect(ports.lookup).not.toHaveBeenCalled();
    });
    it('discards a stale lookup when the search changes', async () => {
        const ports = open({ found: false });
        let resolve: (value: AgreementCustomerLookupResponse) => void = () => {};
        ports.lookup.mockImplementation(
            () =>
                new Promise((done) => {
                    resolve = done;
                })
        );
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: 'old@example.com' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: 'new@example.com' }
        });
        await act(async () => resolve({ found: false }));
        expect(screen.queryByText(/No hay una cuenta/)).not.toBeInTheDocument();
    });
});
