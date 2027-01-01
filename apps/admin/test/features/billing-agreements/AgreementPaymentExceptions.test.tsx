import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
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

function show(action: 'unpaid' | 'unallocated' | 'late', permitted = true) {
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
        status: action === 'late' ? 'SUSPENDED' : 'GRACE_PERIOD',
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
                detail.openInstallment = null;
                detail.payer!.status = action === 'unpaid' ? 'SUSPENDED' : 'ACTIVE';
                return Response.json({
                    success: true,
                    data:
                        action === 'unpaid'
                            ? { outcome: 'SUSPENDED', notice: 'SENT' }
                            : action === 'unallocated'
                              ? {
                                    manualPaymentId: paymentId,
                                    periodStart: '2027-01-01T03:00:00Z',
                                    markId: paymentId,
                                    mark: 'COBRO_DUPLICADO',
                                    outcome: 'OPENED'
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
                name: action === 'unpaid' ? 'Declarar impaga' : 'Registrar pago sin imputar'
            })
        );
        const dialog = within(screen.getByRole('dialog'));
        await dialog.findByText('Período desde el 01/01/2027');
        if (action === 'unpaid')
            expect(dialog.getByText(/Se suspenderá el servicio en todas/)).toBeVisible();
        else expect(dialog.getByText(/cobro duplicado/)).toBeVisible();
        expect(posts).toHaveLength(0);
        fireEvent.click(dialog.getByRole('button', { name: 'Confirmar' }));
        expect(await dialog.findByText('La operación quedó registrada.')).toBeVisible();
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
        expect(screen.queryByRole('button', { name: 'Registrar pago sin imputar' })).toBeNull();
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
        expect(posts).toHaveLength(0);
        fireEvent.click(section.getByRole('button', { name: 'Registrar el pago' }));
        expect(await section.findByRole('status')).toHaveTextContent(/registrado/i);
        expect(posts).toHaveLength(1);
    });
});
