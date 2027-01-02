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
const other = '22222222-2222-4222-8222-222222222222';
const eligibility: AdminAgreementEligibilityResponse = {
    accountLocale: 'es',
    claimed: true,
    hasPartnerProfile: false,
    warnings: [],
    blocking: [],
    currentAgreement: null,
    publicationBlock: null
};
function open(result: AgreementCustomerLookupResponse, actorId = 'staff') {
    const lookup = vi.fn().mockResolvedValue(result);
    const readEligibility = vi.fn().mockResolvedValue(eligibility);
    const searchUsers = vi.fn().mockResolvedValue([
        { value: id, label: 'Personal Name', description: 'personal-1' },
        { value: other, label: 'Personal Name', description: 'personal-2' }
    ]);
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
        fireEvent.click(screen.getByRole('button', { name: 'Personal Name · personal-1' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo completar');
        expect(ports.changed).not.toHaveBeenCalledWith(
            expect.objectContaining({ customer: { kind: 'EXISTING', userId: id } })
        );
        fireEvent.click(screen.getByRole('button', { name: 'Personal Name · personal-1' }));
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
    const nextButton = () => screen.getByRole('button', { name: 'Siguiente' });
    const pick = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const nameBusiness = () =>
        fireEvent.change(screen.getByLabelText('Nombre comercial'), {
            target: { value: 'Business' }
        });
    it('names the chosen customer with what tells apart two people of one name', async () => {
        open({ found: false });
        await search('Personal');
        pick('Personal Name · personal-2');
        expect(
            await screen.findByText('Cliente elegido: Personal Name · personal-2')
        ).toBeVisible();
    });
    it('carries nothing said about one customer over to the next', async () => {
        open({ found: false });
        await search('first@example.com');
        nameBusiness();
        fireEvent.change(screen.getByLabelText('Nombre del cliente'), {
            target: { value: 'First' }
        });
        fireEvent.change(screen.getByLabelText('Notas internas'), { target: { value: 'Note' } });
        fireEvent.click(screen.getByLabelText('El cliente pidió que creemos su cuenta.'));
        await waitFor(() => expect(nextButton()).toBeEnabled());
        await search('second@example.com');
        expect(screen.getByLabelText('El cliente pidió que creemos su cuenta.')).not.toBeChecked();
        for (const label of ['Nombre del cliente', 'Nombre comercial', 'Notas internas'])
            expect(screen.getByLabelText(label)).toHaveValue('');
        expect(nextButton()).toBeDisabled();
    });
    it('keeps what was typed before a first search', async () => {
        open({ found: false });
        nameBusiness();
        await search('first@example.com');
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Business');
    });
    it('drops the chosen customer as soon as the search changes', async () => {
        open({ found: false });
        await search('Personal');
        pick('Personal Name · personal-1');
        await screen.findByText(/Cliente elegido/);
        nameBusiness();
        await waitFor(() => expect(nextButton()).toBeEnabled());
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: 'Someone else' }
        });
        expect(screen.queryByText(/Cliente elegido/)).toBeNull();
        nameBusiness();
        expect(nextButton()).toBeDisabled();
    });
    it('ignores the eligibility of a customer left behind', async () => {
        const ports = open({ found: false });
        let answer: (value: AdminAgreementEligibilityResponse) => void = () => {};
        ports.readEligibility.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                })
        );
        await search('Personal');
        pick('Personal Name · personal-1');
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: 'Someone else' }
        });
        await act(async () => answer(eligibility));
        expect(screen.queryByText(/Cliente elegido/)).toBeNull();
        expect(ports.changed).not.toHaveBeenCalledWith(
            expect.objectContaining({ customer: { kind: 'EXISTING', userId: id } })
        );
    });
    it.each([
        ['OFFERED', null, /ya tiene una oferta pendiente/],
        ['ACTIVE', 'ACTIVE', /ya tiene un acuerdo vigente/],
        ['ACTIVE', null, /ya tiene un acuerdo vigente/],
        ['ACTIVE', 'CANCEL_SCHEDULED', null]
    ] as const)('a current agreement %s with payer %s stops the offer only as the server does', async (status, payerStatus, copy) => {
        const ports = open({ found: false });
        ports.readEligibility.mockResolvedValue({
            ...eligibility,
            currentAgreement: { agreementId: id, status, payerStatus, serviceEndsAt: null }
        });
        await search('Personal');
        pick('Personal Name · personal-1');
        await screen.findByText(/Cliente elegido/);
        nameBusiness();
        if (copy) {
            expect(screen.getByRole('alert')).toHaveTextContent(copy);
            expect(nextButton()).toBeDisabled();
        } else {
            await waitFor(() => expect(nextButton()).toBeEnabled());
            expect(screen.queryByRole('alert')).toBeNull();
        }
    });
    it('does not go on after an eligibility error', async () => {
        const ports = open({ found: false });
        ports.readEligibility.mockRejectedValueOnce(new Error('unavailable'));
        await search('Personal');
        pick('Personal Name · personal-1');
        await screen.findByRole('alert');
        nameBusiness();
        expect(nextButton()).toBeDisabled();
    });
    it('searches with Enter without submitting the step, and says when nobody matches', async () => {
        const ports = open({ found: false });
        ports.searchUsers.mockResolvedValue([]);
        const input = screen.getByLabelText('Buscá por correo o nombre');
        fireEvent.change(input, { target: { value: 'Nobody' } });
        expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
        expect(await screen.findByText(/No encontramos a nadie con ese nombre/)).toBeVisible();
        expect(ports.searchUsers).toHaveBeenCalledExactlyOnceWith('Nobody');
        expect(ports.next).not.toHaveBeenCalled();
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
        fireEvent.click(screen.getByRole('button', { name: 'Personal Name · personal-1' }));
        expect(await screen.findByText(/Acuerdo actual:/)).toBeInTheDocument();
        expect(screen.getByText('Grant permanente')).toBeInTheDocument();
        expect(screen.getByText(/Podés ofrecerle el acuerdo igual/)).toBeInTheDocument();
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
