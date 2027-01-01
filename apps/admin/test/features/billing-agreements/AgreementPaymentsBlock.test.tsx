import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
import { AgreementPaymentsBlock } from '@/features/billing-agreements/components/detail/AgreementPaymentsBlock';
import { agreementKeys } from '@/features/billing-agreements/hooks/useAgreements';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
const permissions = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: permissions }));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    Link: ({ children }: { children: ReactNode }) => <a href="#detail">{children}</a>
}));
const PAYER = '88888888-8888-4888-8888-888888888888';
const INSTALLMENT = '77777777-7777-4777-8777-777777777777';
function manualDetail(first = true) {
    const detail = agreementDetail();
    detail.versions[0]!.paymentMethod = 'MANUAL';
    detail.payer = {
        subscriptionId: PAYER,
        status: first ? 'PENDING_AUTHORIZATION' : 'GRACE_PERIOD',
        nextChargeAt: null,
        graceEndsAt: null,
        serviceEndsAt: null,
        endsIfScheduledAt: null
    };
    detail.openInstallment = {
        manualPaymentId: INSTALLMENT,
        amountMinor: 10000,
        periodStart: '2027-01-01T03:00:00Z',
        dueAt: '2027-01-11T03:00:00Z',
        lastPayableDay: '2027-01-10',
        first
    };
    if (!first) {
        detail.status = 'ACTIVE';
        detail.versions[0]!.status = 'ACTIVE';
    }
    return detail;
}
const preview = {
    subscriptionId: PAYER,
    manualPaymentId: INSTALLMENT,
    periodStart: '2027-01-02T03:00:00Z',
    nextChargeAt: '2027-02-01T03:00:00Z',
    effect: 'S29',
    agreement: {
        periodEnd: '2027-02-01T03:00:00Z',
        lines: [{ vertical: 'partner', planName: 'Custom Partner' }]
    }
};
const registered = {
    outcome: 'REGISTERED',
    effect: 'S29',
    receiptId: INSTALLMENT,
    receiptNumber: 1,
    nextChargeAt: '2027-02-01T03:00:00Z'
};
const answer = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
beforeEach(() => {
    http.mockReset();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    permissions.mockReturnValue([
        PermissionEnum.BILLING_MANAGE_AGREEMENTS,
        PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT
    ]);
});
function show(detail = manualDetail(), full = false) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    client.setQueryData(agreementKeys.detail(detail.agreementId), detail);
    render(
        <QueryClientProvider client={client}>
            {full ? (
                <AgreementDetailScreen agreementId={detail.agreementId} />
            ) : (
                <AgreementPaymentsBlock
                    detail={detail}
                    paymentMethod={detail.versions[0]!.paymentMethod}
                />
            )}
        </QueryClientProvider>
    );
    return client;
}
describe('AgreementPaymentsBlock', () => {
    it('registers the first installment on its payer and sees ACTIVE in place (AC-12.39)', async () => {
        const detail = manualDetail();
        let paid = false;
        http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) => {
            if (url.endsWith('/register')) {
                if (init.method === 'POST') {
                    paid = true;
                    return answer(registered);
                }
                return answer(preview);
            }
            const next = structuredClone(detail);
            if (paid) {
                next.status = 'ACTIVE';
                next.versions[0]!.status = 'ACTIVE';
                next.payer!.status = 'ACTIVE';
                next.openInstallment = null;
            }
            return answer(next);
        });
        show(detail, true);
        fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
        expect(await screen.findByText('Período: del 02/01/2027 al 01/02/2027')).toBeVisible();
        expect(within(screen.getByRole('dialog')).getByText('Custom Partner')).toBeVisible();
        expect(paid).toBe(false);
        fireEvent.change(
            screen.getByRole('textbox', { name: 'Referencia del comprobante (opcional)' }),
            { target: { value: 'bank-ref' } }
        );
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar registro' }));
        await screen.findByText('Activo');
        await screen.findByText('No hay una cuota abierta.');
        expect(
            screen.getByText('Pago registrado. El detalle se actualiza en esta página.')
        ).toBeVisible();
        expect(screen.queryByRole('dialog')).toBeNull();
        const post = http.mock.calls
            .map(([request]) => request)
            .find((request) => request.init.method === 'POST');
        expect(post.url).toContain(
            `/billing-subscription/${PAYER}/manual-payments/${INSTALLMENT}/register`
        );
        expect(JSON.parse(post.init.body)).toEqual({ proofRef: 'bank-ref' });
        expect(screen.getByRole('heading', { name: detail.tradeName })).toBeVisible();
    });
    it('shows the recurring amount, period and last payable market day, never dueAt', () => {
        show(manualDetail(false));
        expect(screen.getByText(/100,00 ARS/)).toBeVisible();
        expect(screen.getByText('Período desde el 01/01/2027')).toBeVisible();
        expect(screen.getByText('Último día para pagar: 10/01/2027')).toBeVisible();
        expect(screen.queryByText(/11\/01\/2027|2027-01/)).toBeNull();
    });
    it('hides the entire CARD block even with a supplied installment (AC-12.40)', () => {
        const detail = manualDetail();
        detail.versions[0]!.paymentMethod = 'CARD';
        show(detail);
        expect(screen.queryByRole('heading', { name: 'Pagos' })).toBeNull();
        expect(http).not.toHaveBeenCalled();
    });
    it.each([
        { held: PermissionEnum.BILLING_MANAGE_AGREEMENTS, missing: 'Registrar pagos manuales' },
        { held: PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT, missing: 'Administrar acuerdos' }
    ])('requires both permissions, missing $missing (AC-10.6)', ({ held, missing }) => {
        permissions.mockReturnValue([held]);
        show();
        expect(screen.queryByRole('button', { name: 'Registrar pago' })).toBeNull();
        expect(
            screen.getByText(`Necesitás el permiso ${missing} para hacer esta acción.`)
        ).toBeVisible();
        expect(http).not.toHaveBeenCalled();
    });
    it('does not register without an installment', () => {
        const detail = manualDetail();
        detail.openInstallment = null;
        show(detail);
        expect(screen.getByText('No hay una cuota abierta.')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Registrar pago' })).toBeNull();
    });
    it.each([
        'AGREEMENT_VERSION_NOT_OFFERED',
        'AGREEMENT_NOT_LIVE'
    ])('rereads on %s without a global duplicate error', async (reason) => {
        http.mockResolvedValue(
            new Response(JSON.stringify({ success: false, error: { reason } }), { status: 409 })
        );
        const client = show();
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
        await screen.findByRole('alert');
        await waitFor(() => expect(invalidate).toHaveBeenCalled());
        expect(invalidate).toHaveBeenCalledWith({ queryKey: agreementKeys.all });
        expect(screen.getByRole('button', { name: 'Confirmar registro' })).toBeDisabled();
        expect(client.getMutationCache().getAll()[0]?.meta).toEqual({ errorNotice: 'silent' });
    });
    it.each([
        [
            'a refusal',
            async () =>
                new Response(
                    JSON.stringify({
                        success: false,
                        error: { reason: 'MANUAL_PAYMENT_NOT_AWAITING' }
                    }),
                    { status: 409 }
                ),
            'Esta cuota ya no espera un pago.'
        ],
        [
            'a lost answer',
            async () => {
                throw new TypeError('network');
            },
            'No se pudo completar'
        ]
    ] as const)('keeps %s on screen after the reread closes the installment', async (_name, respond, copy) => {
        const detail = manualDetail(false);
        let sent = 0;
        http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) => {
            if (init.method === 'POST') {
                sent++;
                return respond();
            }
            if (url.endsWith('/register')) return answer(preview);
            const next = structuredClone(detail);
            if (sent) next.openInstallment = null;
            return answer(next);
        });
        show(detail, true);
        fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
        const confirm = await screen.findByRole('button', { name: 'Confirmar registro' });
        await waitFor(() => expect(confirm).toBeEnabled());
        fireEvent.click(confirm);
        const dialog = within(await screen.findByRole('dialog'));
        expect(await dialog.findByText(/La cuota ya no está abierta/)).toBeVisible();
        expect(dialog.getByRole('alert')).toHaveTextContent(copy);
        expect(screen.getByRole('button', { name: 'Confirmar registro' })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByRole('button', { name: 'Registrar pago' })).toBeNull();
        expect(sent).toBe(1);
    });
    it('can be closed while the preview loads', async () => {
        http.mockImplementation(() => new Promise(() => {}));
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
    it('waits for preview and sends a registration only once', async () => {
        let finish: (response: Response) => void = () => {};
        http.mockImplementation(
            () =>
                new Promise<Response>((resolve) => {
                    finish = resolve;
                })
        );
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
        expect(screen.getByRole('button', { name: 'Confirmar registro' })).toBeDisabled();
        await waitFor(() => expect(http).toHaveBeenCalledTimes(1));
        finish(answer(preview));
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Confirmar registro' })).toBeEnabled()
        );
        const confirm = screen.getByRole('button', { name: 'Confirmar registro' });
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        await waitFor(() => expect(http).toHaveBeenCalledTimes(2));
        expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled();
        finish(answer(registered));
        await screen.findByText('Pago registrado. El detalle se actualiza en esta página.');
    });
});
