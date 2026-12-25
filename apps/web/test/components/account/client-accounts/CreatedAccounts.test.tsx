/**
 * @file CreatedAccounts.test.tsx
 * @description Accounts created for a customer who has not claimed them (HOS-354 §6.7).
 */

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientAccounts } from '@/components/account/client-accounts/ClientAccounts.client';

const api = vi.hoisted(() => ({
    mine: vi.fn(),
    managed: vi.fn(),
    createAccount: vi.fn(),
    drafts: vi.fn(),
    invite: vi.fn(),
    changeEmail: vi.fn()
}));
const { enterAccount, addToast } = vi.hoisted(() => ({
    enterAccount: vi.fn(),
    addToast: vi.fn()
}));
vi.mock('@/lib/api/endpoints-account-access', () => ({ accountAccessApi: api }));
vi.mock('@/lib/act-as/act-as-actions', () => ({ enterAccount }));
vi.mock('@/store/toast-store', () => ({ addToast }));

const item = (over: object = {}) => ({
    id: 'g1',
    email: 'marta@example.com',
    name: 'Marta',
    status: 'APPROVED',
    canEnter: true,
    unclaimed: { accountId: 'u1', invitedAt: null },
    createdAt: '2026-12-01T12:00:00.000Z',
    expiresAt: null,
    ...over
});
const draft = (id: string, name: string, ready: boolean) => ({
    vertical: 'accommodation',
    id,
    name,
    ready,
    chosen: false
});
const serve = (items: readonly object[]) =>
    api.mine.mockResolvedValue({
        ok: true,
        data: { items, pagination: { page: 1, pageSize: 100, total: items.length, totalPages: 1 } }
    });

const user = userEvent.setup({ delay: null });
const setup = (canCreate = true) =>
    render(
        <ClientAccounts
            locale="es"
            canOperate
            canManage={false}
            canCreate={canCreate}
        />
    );
const section = async () =>
    within(await screen.findByRole('region', { name: 'Cuentas que creaste' }));

beforeEach(() => {
    vi.clearAllMocks();
    serve([item()]);
    enterAccount.mockResolvedValue(null);
    api.drafts.mockResolvedValue({
        ok: true,
        data: { listings: [draft('l1', 'Cabañas', true), draft('l2', 'Loft', false)] }
    });
});

describe('accounts created for customers', () => {
    it('needs its own permission', async () => {
        setup(false);

        expect(await screen.findByText('Mis accesos')).toBeInTheDocument();
        expect(screen.queryByText('Cuentas que creaste')).not.toBeInTheDocument();
    });

    it('lists only the ones nobody claimed', async () => {
        serve([item(), item({ id: 'g2', name: 'Pedro', unclaimed: null })]);
        setup();

        const created = await section();
        expect(await created.findByText('Marta')).toBeInTheDocument();
        expect(created.queryByText('Pedro')).not.toBeInTheDocument();
        expect(created.getByText('En preparación')).toBeInTheDocument();
    });

    it('creates one after declaring that the customer asked', async () => {
        api.createAccount.mockResolvedValue({ ok: true, data: { accountId: 'u2', grantId: 'g2' } });
        setup();
        await user.click((await section()).getByRole('button', { name: 'Crear cuenta' }));
        const dialog = within(await screen.findByRole('dialog'));

        await user.type(dialog.getByLabelText(/Nombre del cliente/), 'Ana');
        await user.type(dialog.getByLabelText(/Email del cliente/), 'ana@example.com');
        const asked = dialog.getByRole('checkbox');
        expect(asked).toBeRequired();
        await user.click(asked);
        await user.click(dialog.getByRole('button', { name: 'Crear cuenta' }));

        await waitFor(() =>
            expect(api.createAccount).toHaveBeenCalledExactlyOnceWith({
                name: 'Ana',
                email: 'ana@example.com',
                customerAsked: true
            })
        );
        expect(api.mine.mock.calls.length).toBeGreaterThan(2);
    });

    it('sends the link with the complete listings, and only those can be chosen', async () => {
        api.invite.mockResolvedValue({ ok: true, data: { expiresAt: '2027-01-07T12:00:00.000Z' } });
        setup();
        await user.click(await screen.findByRole('button', { name: 'Avisar al cliente' }));
        const dialog = within(await screen.findByRole('dialog'));

        expect(await dialog.findByRole('checkbox', { name: /Cabañas/ })).toBeChecked();
        expect(dialog.getByRole('checkbox', { name: /Loft/ })).toBeDisabled();
        await user.click(dialog.getByRole('button', { name: 'Enviar link' }));

        await waitFor(() =>
            expect(api.invite).toHaveBeenCalledExactlyOnceWith({
                accountId: 'u1',
                listings: [{ vertical: 'accommodation', id: 'l1' }]
            })
        );
        expect(addToast).toHaveBeenCalledWith({ type: 'success', message: 'Link enviado.' });
    });

    it('fixes the email from where it is about to be used, and shows why it cannot', async () => {
        api.changeEmail.mockResolvedValue({
            ok: false,
            error: { status: 409, reason: 'ACCOUNT_EXISTS', message: 'x' }
        });
        setup();
        await user.click(await screen.findByRole('button', { name: 'Avisar al cliente' }));
        await user.click(await screen.findByRole('button', { name: 'Corregir email' }));
        const field = await screen.findByLabelText(/Email del cliente/);
        expect(field).toHaveValue('marta@example.com');

        await user.clear(field);
        await user.type(field, 'marta.g@example.com');
        await user.click(screen.getByRole('button', { name: 'Guardar' }));

        expect(await screen.findByText(/Ese email ya tiene una cuenta/)).toBeInTheDocument();
        expect(api.changeEmail).toHaveBeenCalledWith({
            accountId: 'u1',
            email: 'marta.g@example.com'
        });
    });

    it('enters with its own reason', async () => {
        setup();

        await user.click((await section()).getByRole('button', { name: 'Entrar' }));

        await waitFor(() =>
            expect(enterAccount).toHaveBeenCalledWith({
                input: { grantId: 'g1', reason: 'Preparar la cuenta que creé para el cliente' },
                locale: 'es'
            })
        );
    });
});
