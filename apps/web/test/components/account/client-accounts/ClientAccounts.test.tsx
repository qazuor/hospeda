/**
 * @file ClientAccounts.test.tsx
 * @description «Cuentas de clientes» and the customer's own history (HOS-354 §8, AC-22).
 */

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientAccounts } from '@/components/account/client-accounts/ClientAccounts.client';
import { SupportAccessSection } from '@/components/account/SupportAccessSection.client';

const api = vi.hoisted(() => ({
    mine: vi.fn(),
    request: vi.fn(),
    managed: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    assign: vi.fn(),
    revoke: vi.fn(),
    history: vi.fn(),
    revokeOwn: vi.fn()
}));
const { enterAccount, addToast } = vi.hoisted(() => ({
    enterAccount: vi.fn(),
    addToast: vi.fn()
}));
vi.mock('@/lib/api/endpoints-account-access', () => ({ accountAccessApi: api }));
vi.mock('@/lib/act-as/act-as-actions', () => ({ enterAccount }));
vi.mock('@/store/toast-store', () => ({ addToast }));

const page = (items: readonly object[], totalPages = 1) => ({
    ok: true,
    data: { items, pagination: { page: 1, pageSize: 20, total: items.length, totalPages } }
});
const OK = { ok: true, data: { id: 'g1', status: 'APPROVED' } };
const REASON = 'Pidió ayuda con las fotos';
const mineItem = (over: object = {}) => ({
    id: 'g1',
    email: 'ana@example.com',
    name: 'Ana',
    status: 'APPROVED',
    canEnter: true,
    createdAt: '2026-12-01T12:00:00.000Z',
    expiresAt: null,
    unclaimed: null,
    ...over
});
const managedItem = (over: object = {}) => ({
    id: 'g1',
    status: 'PENDING',
    origin: 'REQUESTED',
    reason: REASON,
    operatorName: 'Leo',
    operatorEmail: 'leo@example.com',
    accountEmail: 'ana@example.com',
    accountName: 'Ana',
    accountExists: true,
    accountIsStaff: false,
    expired: false,
    createdAt: '2026-12-01T12:00:00.000Z',
    decidedAt: null,
    expiresAt: null,
    ...over
});
const serveManaged = (pending: readonly object[], live: readonly object[]) =>
    api.managed.mockImplementation(async ({ status }: { readonly status: string }) =>
        page(status === 'PENDING' ? pending : live)
    );

/**
 * Closing the dialog runs `history.go(-1)`, which cancels the page load that
 * `enterAccount` has just started: the page then shows the operator while the session
 * is already the customer's.
 */
const expectStaysOpenAndBusy = async (dialog: HTMLElement): Promise<void> => {
    await waitFor(() => expect(enterAccount).toHaveBeenCalled());
    // Lets the submit handler settle, so a dialog that closes late is caught too.
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
};

beforeEach(() => {
    vi.clearAllMocks();
    enterAccount.mockResolvedValue(null);
});

describe('an operator', () => {
    const setup = () => {
        render(
            <ClientAccounts
                locale="es"
                canOperate
                canManage={false}
                canCreate={false}
            />
        );
        return userEvent.setup({ delay: null });
    };

    it('enters an account with a reason', async () => {
        api.mine.mockResolvedValue(page([mineItem()]));
        const user = setup();

        await user.click(await screen.findByRole('button', { name: 'Entrar' }));
        const dialog = await screen.findByRole('dialog');
        await user.type(within(dialog).getByRole('textbox'), REASON);
        await user.click(within(dialog).getByRole('button', { name: 'Entrar' }));

        expect(enterAccount).toHaveBeenCalledWith({
            input: { grantId: 'g1', reason: REASON },
            locale: 'es'
        });
        await expectStaysOpenAndBusy(dialog);
        expect(api.managed).not.toHaveBeenCalled();
    });

    it('does not offer to enter without a live access', async () => {
        api.mine.mockResolvedValue(
            page([
                mineItem({ canEnter: false, expiresAt: '2026-12-02T12:00:00.000Z' }),
                mineItem({ id: 'g2', name: null, status: 'PENDING', canEnter: false })
            ])
        );
        setup();

        expect(await screen.findByText('Vencido')).toBeInTheDocument();
        expect(screen.getByText('Pendiente')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Entrar' })).toBeNull();
    });

    it('asks for access and keeps the form open, with the message, when it fails', async () => {
        api.mine.mockResolvedValue(page([]));
        api.request
            .mockResolvedValueOnce({ ok: false, error: { status: 429, message: 'x' } })
            .mockResolvedValueOnce({ ok: true, data: { sent: true } });
        const user = setup();

        await user.click(await screen.findByRole('button', { name: 'Pedir acceso' }));
        const dialog = await screen.findByRole('dialog');
        const [email, reason] = within(dialog).getAllByRole('textbox');
        await user.type(email as HTMLElement, 'ana@example.com');
        await user.type(reason as HTMLElement, REASON);
        const send = within(dialog).getByRole('button', { name: 'Enviar pedido' });
        await user.click(send);
        expect(await within(dialog).findByRole('alert')).toBeInTheDocument();

        await user.click(send);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(api.request).toHaveBeenLastCalledWith({ email: 'ana@example.com', reason: REASON });
        expect(api.mine).toHaveBeenCalledTimes(2);
    });

    it('shows an error, not an empty list, when it cannot load', async () => {
        api.mine.mockResolvedValue({ ok: false, error: { status: 500, message: 'x' } });
        setup();

        expect(await screen.findByRole('button', { name: /reintentar/i })).toBeInTheDocument();
        expect(screen.queryByText('Todavía no tenés accesos')).toBeNull();
    });
});

describe('a manager', () => {
    const setup = () => {
        render(
            <ClientAccounts
                locale="es"
                canOperate
                canManage
                canCreate={false}
            />
        );
        return userEvent.setup({ delay: null });
    };

    it('approves with an expiry', async () => {
        serveManaged([managedItem()], []);
        api.approve.mockResolvedValue(OK);
        const user = setup();

        await user.click(await screen.findByRole('button', { name: 'Aprobar' }));
        const dialog = await screen.findByRole('dialog');
        await user.type(within(dialog).getByRole('spinbutton'), '30');
        await user.click(within(dialog).getByRole('button', { name: 'Aprobar' }));

        await waitFor(() =>
            expect(api.approve).toHaveBeenCalledWith({ id: 'g1', expiresInDays: 30 })
        );
    });

    it.each([
        ['Sin cuenta', { accountExists: false }],
        ['Cuenta del equipo', { accountIsStaff: true }]
    ])('cannot approve a request marked «%s»', async (label, over) => {
        serveManaged([managedItem(over)], []);
        setup();

        expect(await screen.findByText(label)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Aprobar' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Rechazar' })).toBeEnabled();
    });

    it('names an access born with the account, not its internal reason code', async () => {
        serveManaged(
            [],
            [managedItem({ status: 'APPROVED', origin: 'CREATED', reason: 'account_provisioned' })]
        );
        setup();

        expect(await screen.findByText('Cuenta creada para el cliente')).toBeInTheDocument();
        expect(screen.queryByText('account_provisioned')).not.toBeInTheDocument();
    });

    it('takes an access away only after confirming', async () => {
        serveManaged([], [managedItem({ status: 'APPROVED' })]);
        api.revoke.mockResolvedValue(OK);
        const user = setup();

        await user.click(await screen.findByRole('button', { name: 'Quitar acceso' }));
        expect(api.revoke).not.toHaveBeenCalled();
        const dialog = await screen.findByRole('alertdialog');
        await user.click(within(dialog).getByRole('button', { name: 'Quitar acceso' }));

        await waitFor(() => expect(api.revoke).toHaveBeenCalledWith({ id: 'g1' }));
    });

    it('enters any account by its email', async () => {
        serveManaged([], []);
        const user = setup();

        await user.click(await screen.findByRole('button', { name: 'Entrar con un email' }));
        const dialog = await screen.findByRole('dialog');
        const [email, reason] = within(dialog).getAllByRole('textbox');
        await user.type(email as HTMLElement, 'ana@example.com');
        await user.type(reason as HTMLElement, REASON);
        await user.click(within(dialog).getByRole('button', { name: 'Entrar' }));

        expect(enterAccount).toHaveBeenCalledWith({
            input: { email: 'ana@example.com', reason: REASON },
            locale: 'es'
        });
        await expectStaysOpenAndBusy(dialog);
    });
});

describe('the history of the customer', () => {
    const history = {
        grants: [{ id: 'g1', since: '2026-12-01T12:00:00.000Z', expiresAt: null }],
        sessions: [
            {
                startedAt: '2026-12-02T12:00:00.000Z',
                endedAt: '2026-12-02T12:25:00.000Z',
                areas: ['PHOTOS', 'PROFILE']
            },
            {
                startedAt: '2026-12-01T12:00:00.000Z',
                endedAt: '2026-12-01T12:01:00.000Z',
                areas: []
            }
        ],
        totalSessions: 2
    };

    it('shows how long, what changed, and lets them take the access away', async () => {
        api.history.mockResolvedValue({ ok: true, data: history });
        api.revokeOwn.mockResolvedValue(OK);
        const user = userEvent.setup({ delay: null });
        render(<SupportAccessSection locale="es" />);

        expect(await screen.findByText('25 minutos')).toBeInTheDocument();
        expect(screen.getByText('Cambios en: fotos, perfil')).toBeInTheDocument();
        expect(screen.getByText('Sin cambios')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Quitar acceso' }));
        const dialog = await screen.findByRole('alertdialog');
        await user.click(within(dialog).getByRole('button', { name: 'Quitar acceso' }));

        await waitFor(() => expect(api.revokeOwn).toHaveBeenCalledWith({ id: 'g1' }));
    });

    it('stays out of sight when nobody can enter nor ever did', async () => {
        api.history.mockResolvedValue({
            ok: true,
            data: { grants: [], sessions: [], totalSessions: 0 }
        });
        const { container } = render(<SupportAccessSection locale="es" />);
        await waitFor(() => expect(api.history).toHaveBeenCalled());

        expect(container).toBeEmptyDOMElement();
    });
});
