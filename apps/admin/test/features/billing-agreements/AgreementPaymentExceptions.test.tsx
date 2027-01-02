import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
import { formatDateWithTime } from '@/lib/format-helpers';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const state = vi.hoisted(() => ({ http: vi.fn(), permissions: [] as string[] }));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: state.http }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => state.permissions,
    useHasPermission: (permission: string) => state.permissions.includes(permission)
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    Link: ({ children }: { children: ReactNode }) => <span>{children}</span>
}));
const payerId = '77777777-7777-4777-8777-777777777777';
const paymentId = '88888888-8888-4888-8888-888888888888';
beforeEach(() => {
    state.http.mockReset();
    state.permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
});

function show(
    action: 'unpaid' | 'unallocated' | 'late',
    permitted = true,
    options: {
        notice?: 'SENT' | 'FAILED' | 'NO_RECIPIENT';
        outcome?: 'OPENED' | 'ACCUMULATED';
        failure?: 'lost' | 'refused';
        active?: boolean;
    } = {}
) {
    if (permitted)
        state.permissions.push(
            action === 'unpaid'
                ? PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID
                : PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT
        );
    if (action === 'late') state.permissions.push(PermissionEnum.BILLING_SUBSCRIPTION_INSPECT);
    const detail = agreementDetail();
    detail.status = 'ACTIVE';
    detail.versions[0]!.status = 'ACTIVE';
    detail.versions[0]!.paymentMethod = 'MANUAL';
    detail.versions[0]!.graceDays = null;
    detail.payer = {
        subscriptionId: payerId,
        status: options.active ? 'ACTIVE' : action === 'late' ? 'SUSPENDED' : 'GRACE_PERIOD',
        nextChargeAt: null,
        graceEndsAt: null,
        serviceEndsAt: null,
        endsIfScheduledAt: null
    };
    if (action === 'unpaid')
        detail.openInstallment = {
            manualPaymentId: paymentId,
            amountMinor: 10000,
            periodStart: '2027-01-01T03:00:00Z',
            dueAt: '2027-01-01T03:00:00Z',
            lastPayableDay: '2027-01-10',
            first: false
        };
    const actPath = `/api/v1/admin/billing-subscription/${payerId}/manual-payments/${action === 'unallocated' ? 'unallocated' : `${paymentId}/${action === 'late' ? 'register-late' : 'declare-unpaid'}`}`;
    const posts: unknown[] = [];
    state.http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) => {
        if (url.endsWith(`/agreements/${detail.agreementId}`))
            return Response.json({ success: true, data: detail });
        if (url.endsWith(actPath)) {
            if (init.method === 'POST') {
                posts.push(init.body);
                if (options.failure === 'lost') throw new Error('Response lost after write');
                if (options.failure === 'refused')
                    return Response.json(
                        {
                            success: false,
                            error: { code: 'CONFLICT', reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' }
                        },
                        { status: 409 }
                    );
                detail.openInstallment = null;
                detail.payer!.status = action === 'unpaid' ? 'SUSPENDED' : 'ACTIVE';
                return Response.json({
                    success: true,
                    data:
                        action === 'unpaid'
                            ? { outcome: 'SUSPENDED', notice: options.notice ?? 'SENT' }
                            : action === 'unallocated'
                              ? {
                                    manualPaymentId: paymentId,
                                    periodStart: '2027-01-01T03:00:00Z',
                                    markId: paymentId,
                                    mark: 'COBRO_DUPLICADO',
                                    outcome: options.outcome ?? 'OPENED'
                                }
                              : {
                                    effect: 'S7',
                                    nextChargeAt: '2027-02-01T03:00:00Z',
                                    periodStart: '2027-01-01T03:00:00Z',
                                    reimputedFrom: null,
                                    receiptId: paymentId
                                }
                });
            }
            return Response.json({
                success: true,
                data:
                    action === 'unpaid'
                        ? {
                              subscriptionId: payerId,
                              manualPaymentId: paymentId,
                              periodStart: '2027-01-01T03:00:00Z',
                              effect: 'S6'
                          }
                        : action === 'unallocated'
                          ? {
                                subscriptionId: payerId,
                                periodStart: '2027-01-01T03:00:00Z',
                                mark: 'COBRO_DUPLICADO'
                            }
                          : {
                                subscriptionId: payerId,
                                manualPaymentId: paymentId,
                                periodStart: '2027-01-01T03:00:00Z',
                                reimputedPeriodStart: '2027-01-11T03:00:00Z',
                                nextChargeAt: '2027-02-01T03:00:00Z',
                                effect: 'S7',
                                periodCase: 'REIMPUTED',
                                nextChargeOverdue: false,
                                lines: [
                                    {
                                        vertical: 'partner',
                                        planName: 'Partner plan',
                                        returns: {
                                            kind: 'PARTNER',
                                            partner: { name: 'Shop', slug: 'shop' },
                                            outcome: 'GOLD_PAGE_RETURNS'
                                        }
                                    },
                                    {
                                        vertical: 'accommodation',
                                        planName: 'Hotel plan',
                                        returns: {
                                            kind: 'LISTINGS',
                                            vertical: 'accommodation',
                                            limit: 2,
                                            listings: [
                                                {
                                                    id: paymentId,
                                                    name: 'Hotel',
                                                    publicationStatus: 'UNPUBLISHED_BY_BILLING',
                                                    outcome: 'RETURNS'
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
            });
        }
        if (url.endsWith('/manual-payments'))
            return Response.json({
                success: true,
                data: [
                    {
                        id: paymentId,
                        periodStart: '2027-01-01T03:00:00Z',
                        status: 'DECLARED_UNPAID',
                        registeredBy: null,
                        registeredAt: null,
                        proofRef: null
                    }
                ]
            });
        throw new Error(`Unexpected request: ${url}`);
    });
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            <AgreementDetailScreen agreementId={detail.agreementId} />
        </QueryClientProvider>
    );
    return posts;
}

describe('A6.26 money exceptions through the agreement detail', () => {
    it.each([
        'unpaid',
        'unallocated'
    ] as const)('previews and confirms %s on the payer, surviving rereads', async (action) => {
        const posts = show(action);
        fireEvent.click(
            await screen.findByRole('button', {
                name: action === 'unpaid' ? 'Declarar impaga' : 'Anotar transferencia suelta'
            })
        );
        const dialog = within(screen.getByRole('dialog'));
        if (action === 'unpaid')
            expect(await dialog.findByText(/Se suspenderá el servicio en todas/)).toBeVisible();
        else expect(await dialog.findByText('Ya hay un pago para este período.')).toBeVisible();
        expect(posts).toHaveLength(0);
        fireEvent.click(dialog.getByRole('button', { name: 'Confirmar' }));
        expect(
            await dialog.findByText(action === 'unpaid' ? /se envió el aviso/ : /Se abrió un caso/)
        ).toBeVisible();
        expect(posts).toHaveLength(1);
    });
    it.each([
        'unpaid',
        'unallocated',
        'late'
    ] as const)('does not offer %s without its permission', async (action) => {
        show(action, false);
        await screen.findByRole('heading', { name: 'Pagos' });
        expect(screen.queryByRole('button', { name: 'Declarar impaga' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Anotar transferencia suelta' })).toBeNull();
        expect(screen.queryByTestId('late-manual-payment-section')).toBeNull();
    });
    it('shows the late-payment return for both lines, period and next installment before confirming', async () => {
        const posts = show('late');
        const section = within(await screen.findByTestId('late-manual-payment-section'));
        fireEvent.click(await section.findByRole('button'));
        const preview = await section.findByTestId('late-manual-payment-preview');
        expect(within(preview).getAllByTestId('late-manual-payment-line')).toHaveLength(2);
        expect(within(preview).getByText('Partner plan')).toBeVisible();
        expect(within(preview).getByText('Hotel plan')).toBeVisible();
        expect(within(preview).getByTestId('late-manual-payment-period')).toHaveTextContent(/2027/);
        expect(within(preview).getByTestId('late-manual-payment-period')).toHaveTextContent(
            formatDateWithTime({ date: '2027-02-01T03:00:00Z', locale: 'es' })
        );
        expect(posts).toHaveLength(0);
        fireEvent.click(section.getByRole('button', { name: 'Registrar el pago' }));
        expect(await section.findByRole('status')).toHaveTextContent(/registrado/i);
        expect(posts).toHaveLength(1);
    });
    it.each([
        'FAILED',
        'NO_RECIPIENT'
    ] as const)('preserves suspension notice %s after a detail reread', async (notice) => {
        show('unpaid', true, { notice });
        fireEvent.click(await screen.findByRole('button', { name: 'Declarar impaga' }));
        const dialog = within(screen.getByRole('dialog'));
        await dialog.findByText(/Se suspenderá el servicio en todas/);
        fireEvent.click(dialog.getByRole('button', { name: 'Confirmar' }));
        expect(
            await dialog.findByText(
                notice === 'FAILED' ? /no se pudo enviar el aviso/ : /no había destinatario/
            )
        ).toBeVisible();
        await waitFor(() =>
            expect(
                state.http.mock.calls.filter(([r]) => r.url.includes('/agreements/')).length
            ).toBeGreaterThan(1)
        );
        expect(dialog.getByRole('status')).toBeVisible();
    });
    it('sends proof and shows an accumulated transfer outcome', async () => {
        const posts = show('unallocated', true, { outcome: 'ACCUMULATED' });
        fireEvent.click(await screen.findByRole('button', { name: 'Anotar transferencia suelta' }));
        fireEvent.change(await screen.findByLabelText('Comprobante (opcional)'), {
            target: { value: ' proof-42 ' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByText(/caso de Conciliación existente/)).toBeVisible();
        expect(JSON.parse(String(posts[0]))).toEqual({ proofRef: 'proof-42' });
    });
    it('blocks a second unallocated POST after a lost response, including after closing', async () => {
        const posts = show('unallocated', true, { failure: 'lost' });
        fireEvent.click(await screen.findByRole('button', { name: 'Anotar transferencia suelta' }));
        await screen.findByLabelText('Comprobante (opcional)');
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByText(/No sabemos si la operación se completó/)).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
        await waitFor(() =>
            expect(
                state.http.mock.calls.filter(([r]) => r.url.includes('/agreements/')).length
            ).toBeGreaterThan(1)
        );
        fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0]!);
        expect(screen.getByRole('button', { name: 'Anotar transferencia suelta' })).toBeDisabled();
        expect(posts).toHaveLength(1);
    });
    it.each([
        'unpaid',
        'unallocated'
    ] as const)('rereads on %s refusal and clears the old error on reopening', async (action) => {
        show(action, true, { failure: 'refused' });
        const name = action === 'unpaid' ? 'Declarar impaga' : 'Anotar transferencia suelta';
        fireEvent.click(await screen.findByRole('button', { name }));
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Confirmar' })).toBeEnabled()
        );
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await within(screen.getByRole('dialog')).findByRole('alert');
        await waitFor(() =>
            expect(
                state.http.mock.calls.filter(([r]) => r.url.includes('/agreements/')).length
            ).toBeGreaterThan(1)
        );
        fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0]!);
        fireEvent.click(screen.getByRole('button', { name }));
        expect(within(screen.getByRole('dialog')).queryByRole('alert')).toBeNull();
    });
    it('does not offer declaring unpaid outside the grace period', async () => {
        show('unpaid', true, { active: true });
        await screen.findByRole('heading', { name: 'Pagos' });
        expect(screen.queryByRole('button', { name: 'Declarar impaga' })).toBeNull();
    });
    it('clears the late-payment agreement refusal when going back', async () => {
        show('late', true, { failure: 'refused' });
        const section = within(await screen.findByTestId('late-manual-payment-section'));
        fireEvent.click(await section.findByRole('button'));
        await section.findByTestId('late-manual-payment-preview');
        fireEvent.click(section.getByRole('button', { name: 'Registrar el pago' }));
        await section.findByRole('alert');
        fireEvent.click(section.getByRole('button', { name: 'Volver' }));
        expect(section.queryByRole('alert')).toBeNull();
    });
});
