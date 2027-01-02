/** Replacing and withdrawing the pending offer, through the detail screen and its real reread. */
import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { PermissionEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
const permissions = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: permissions }));
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ isLoading: false, user: { id: 'staff' } })
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    Link: ({
        to,
        params = {},
        children
    }: {
        to: string;
        params?: Record<string, string>;
        children: ReactNode;
    }) => (
        <a
            href={Object.entries(params).reduce(
                (path, [key, value]) => path.replace(`$${key}`, value),
                to
            )}
        >
            {children}
        </a>
    )
}));

const ID = '11111111-1111-4111-8111-111111111111';
const server: {
    detail: AdminAgreementDetailResponse;
    readFails: boolean;
    withdraw: () => Promise<unknown>;
} = {
    detail: agreementDetail(),
    readFails: false,
    withdraw: async () => undefined
};

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refuse = (status: number, reason?: string) =>
    reply({ success: false, error: { message: 'refused', reason } }, status);

const withdrawnDetail = (): AdminAgreementDetailResponse => ({
    ...agreementDetail(),
    status: 'WITHDRAWN'
});

beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    permissions.mockReturnValue([PermissionEnum.BILLING_MANAGE_AGREEMENTS]);
    server.detail = agreementDetail();
    server.readFails = false;
    server.withdraw = async () => {
        server.detail = withdrawnDetail();
        return { agreementId: ID, versionId: agreementDetail().versions[0]?.versionId };
    };
    http.mockReset();
    http.mockImplementation(async ({ url, init }: { url: string; init?: RequestInit }) => {
        if (url.endsWith(`/agreements/${ID}/withdraw`) && init?.method === 'POST') {
            const result = await server.withdraw();
            return result instanceof Response ? result : reply({ success: true, data: result });
        }
        if (url.endsWith(`/agreements/${ID}`)) {
            if (server.readFails) throw new TypeError('Failed to fetch');
            return reply({ success: true, data: server.detail });
        }
        return refuse(404);
    });
});

const show = () =>
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <AgreementDetailScreen agreementId={ID} />
        </QueryClientProvider>
    );
const posts = () => http.mock.calls.filter(([request]) => request.init?.method === 'POST');
const replaceLink = () => screen.queryByRole('link', { name: 'Reemplazar oferta' });
const withdrawButton = () => screen.queryByRole('button', { name: 'Retirar oferta' });
const confirmButton = () => screen.queryByRole('button', { name: 'Retirar la oferta' });
const openDialog = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Retirar oferta' }));
    return screen.getByRole('alertdialog');
};
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Retirar la oferta' }));

describe('AgreementOfferActions', () => {
    it('offers both actions on a pending offer', async () => {
        show();

        expect(await screen.findByRole('link', { name: 'Reemplazar oferta' })).toHaveAttribute(
            'href',
            `/clientes/acuerdos/${ID}/reemplazar`
        );
        expect(withdrawButton()).toBeInTheDocument();
    });

    it.each([
        'ACTIVE',
        'ENDED',
        'WITHDRAWN'
    ] as const)('offers neither action on a %s agreement', async (status) => {
        server.detail = { ...agreementDetail(), status };
        show();

        await screen.findAllByText('Example agreement');
        expect(replaceLink()).toBeNull();
        expect(withdrawButton()).toBeNull();
    });

    it('offers nothing without the agreement permission', async () => {
        permissions.mockReturnValue([]);
        show();

        await waitFor(() => expect(replaceLink()).toBeNull());
        expect(withdrawButton()).toBeNull();
    });

    it('says what happens and only sends after confirming, keeping the result', async () => {
        show();
        const dialog = await openDialog();

        expect(within(dialog).getByText(/El enlace deja de funcionar/)).toBeInTheDocument();
        expect(within(dialog).getByText(/el cliente queda destrabado/)).toBeInTheDocument();
        expect(posts()).toHaveLength(0);
        confirm();

        expect(await screen.findByText(/Retiraste la oferta/)).toHaveRole('status');
        expect(withdrawButton()).toBeNull();
        expect(replaceLink()).toBeNull();
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(posts()).toHaveLength(1);
    });

    it('sends once while the request is travelling', async () => {
        server.withdraw = () => new Promise(() => undefined);
        show();
        await openDialog();
        const button = screen.getByRole('button', { name: 'Retirar la oferta' });

        fireEvent.click(button);
        fireEvent.click(button);

        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Retirando…' })).toBeDisabled()
        );
        expect(posts()).toHaveLength(1);
    });

    it.each([
        ['AGREEMENT_PAYER_AUTHORIZING', 409, /autorizando el pago/],
        ['PREVIOUS_ATTEMPT_IN_PROGRESS', 409, /procesando el intento anterior/],
        ['ADMINISTRATIVE_ACTION_FORBIDDEN', 403, /acuerdo propio/]
    ] as const)('shows the %s refusal inside the confirmation', async (reason, status, text) => {
        server.withdraw = async () => refuse(status, reason);
        show();
        const dialog = await openDialog();
        confirm();

        expect(await within(dialog).findByText(text)).toBeInTheDocument();
        expect(confirmButton()).toBeEnabled();
    });

    it('forgets an old refusal when the confirmation is reopened', async () => {
        server.withdraw = async () => refuse(409, 'AGREEMENT_PAYER_AUTHORIZING');
        show();
        await openDialog();
        confirm();
        await screen.findByText(/autorizando el pago/);

        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await openDialog();

        await waitFor(() => expect(screen.queryByText(/autorizando el pago/)).toBeNull());
    });

    it('does not offer to repeat a lost request until the agreement is read again', async () => {
        server.withdraw = async () => {
            server.readFails = true;
            throw new TypeError('Failed to fetch');
        };
        show();
        await openDialog();
        confirm();

        expect(await screen.findByText(/No pudimos confirmar/)).toBeInTheDocument();
        expect(confirmButton()).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await openDialog();
        expect(confirmButton()).toBeDisabled();

        server.readFails = false;
        fireEvent.click(screen.getByRole('button', { name: 'Consultar el acuerdo' }));

        expect(await screen.findByText(/la oferta sigue pendiente/)).toBeInTheDocument();
        expect(confirmButton()).toBeEnabled();
    });

    it('reads before offering to repeat when the server failed after withdrawing', async () => {
        server.withdraw = async () => {
            server.detail = withdrawnDetail();
            return refuse(500);
        };
        show();
        const dialog = await openDialog();
        confirm();

        expect(
            await within(dialog).findByText(/ya no tiene una oferta pendiente/)
        ).toBeInTheDocument();
        expect(confirmButton()).toBeNull();
        expect(within(dialog).getAllByRole('alert')).toHaveLength(1);
    });
});
