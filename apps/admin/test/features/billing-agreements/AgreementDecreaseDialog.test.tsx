import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    Link: ({ children }: { children: ReactNode }) => <span>{children}</span>
}));
beforeEach(() => {
    http.mockReset();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
});

function show(method: 'CARD' | 'MANUAL' = 'CARD', due: boolean | 'unknown' = false) {
    const detail = agreementDetail();
    detail.status = 'ACTIVE';
    const version = detail.versions[0]!;
    version.status = 'ACTIVE';
    version.paymentMethod = method;
    version.graceDays = method === 'MANUAL' ? null : 3;
    version.items = ['First item', 'Second item'];
    detail.payer = {
        subscriptionId: '77777777-7777-4777-8777-777777777777',
        status: 'ACTIVE',
        nextChargeAt:
            due === 'unknown' ? null : due ? '2020-01-01T03:00:00Z' : '2099-02-01T03:00:00Z',
        serviceEndsAt: null,
        endsIfScheduledAt: null,
        graceEndsAt: null
    };
    http.mockImplementation(async ({ init }: { init?: RequestInit }) => {
        if (init?.method === 'POST') throw new Error('Unexpected POST');
        return Response.json({ success: true, data: detail });
    });
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    render(
        <QueryClientProvider client={client}>
            <AgreementDetailScreen agreementId={detail.agreementId} />
        </QueryClientProvider>
    );
    return { detail, version, client };
}

async function open() {
    fireEvent.click(await screen.findByRole('button', { name: 'Bajar el precio' }));
}

describe('A6.23 decrease through the detail screen', () => {
    it.each([
        201, 202
    ])('preserves complete terms and the %s result across a real reread', async (status) => {
        const { detail, version } = show();
        await open();
        http.mockImplementation(async ({ init }: { init?: RequestInit }) => {
            if (init?.method === 'POST') {
                expect(JSON.parse(String(init.body))).toEqual({
                    paymentMethod: 'CARD',
                    cycle: 'monthly',
                    graceDays: 3,
                    amountMinor: 9000,
                    items: ['First item', 'Second item'],
                    lines: version.lines.map(({ vertical, planVersionId }) => ({
                        vertical,
                        planVersionId
                    }))
                });
                version.status = 'SUPERSEDED';
                detail.versions.unshift({
                    ...version,
                    versionId: '88888888-8888-4888-8888-888888888888',
                    status: status === 201 ? 'ACTIVE' : 'APPLYING',
                    amountMinor: 9000,
                    changeKind: 'DECREASE'
                });
                return Response.json(
                    {
                        success: true,
                        data: {
                            versionId: detail.versions[0]!.versionId,
                            changeKind: 'DECREASE',
                            applied: status === 201,
                            status: status === 201 ? 'ACTIVE' : 'APPLYING'
                        }
                    },
                    { status }
                );
            }
            return Response.json({ success: true, data: detail });
        });
        fireEvent.change(screen.getByLabelText('Nuevo importe en pesos'), {
            target: { value: '90' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        const dialog = within(screen.getByRole('dialog'));
        expect(
            await dialog.findByText(
                status === 201 ? 'El nuevo precio quedó confirmado.' : /El cambio se envió/
            )
        ).toBeVisible();
        expect(
            http.mock.calls.filter(([request]) => request.init?.method === 'GET').length
        ).toBeGreaterThan(1);
    });
    it('rejects a greater amount without sending', async () => {
        show();
        await open();
        fireEvent.change(screen.getByLabelText('Nuevo importe en pesos'), {
            target: { value: '101' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByText(/Ingresá un importe en pesos enteros/)).toBeVisible();
        expect(http.mock.calls.some(([request]) => request.init?.method === 'POST')).toBe(false);
    });
    it.each([false, true])('shows the MANUAL rule and due=%s before confirmation', async (due) => {
        show('MANUAL', due);
        await open();
        expect(screen.getByText(/Una cuota que ya corresponde cobrar/)).toBeVisible();
        if (due) {
            expect(screen.getByText(/Registrá ese pago antes de bajar/)).toBeVisible();
            expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
        } else
            expect(screen.getByText('El nuevo importe se aplica desde 01/02/2099.')).toBeVisible();
    });
    it.each([
        'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
        'ADMINISTRATIVE_ACTION_FORBIDDEN'
    ])('shows %s and rereads on refusal', async (reason) => {
        const { detail } = show();
        await open();
        http.mockImplementation(async ({ init }: { init?: RequestInit }) =>
            init?.method === 'POST'
                ? Response.json(
                      { success: false, error: { code: 'VALIDATION_ERROR', reason } },
                      { status: 422 }
                  )
                : Response.json({ success: true, data: detail })
        );
        fireEvent.change(screen.getByLabelText('Nuevo importe en pesos'), {
            target: { value: '90' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByRole('alert')).not.toHaveTextContent('No se pudo');
        await waitFor(() =>
            expect(
                http.mock.calls.filter(([r]) => r.init?.method === 'GET').length
            ).toBeGreaterThan(1)
        );
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        // A dirty form asks for discard before opening another confirmation.
        const discard = screen.queryByRole('button', { name: /Descartar/ });
        if (discard) fireEvent.click(discard);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await open();
        expect(within(screen.getByRole('dialog')).queryByRole('alert')).toBeNull();
    });
    it('does not invent a due installment when the next charge date is missing', async () => {
        show('MANUAL', 'unknown');
        await open();
        expect(
            screen.getByText(/El cobro del acuerdo no permite bajar el precio ahora/)
        ).toBeVisible();
        expect(screen.queryByText(/Registrá ese pago antes de bajar/)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
    });
    it('blocks an open installment even with an active payer and a future next charge', async () => {
        const { detail, client } = show('MANUAL');
        await screen.findByRole('button', { name: 'Bajar el precio' });
        detail.openInstallment = {
            manualPaymentId: '88888888-8888-4888-8888-888888888888',
            amountMinor: 10000,
            periodStart: '2027-01-01T03:00:00Z',
            dueAt: '2027-01-01T03:00:00Z',
            lastPayableDay: '2027-01-10',
            first: false
        };
        await client.invalidateQueries();
        await open();
        expect(screen.getByText(/Registrá ese pago antes de bajar/)).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
    });
});
