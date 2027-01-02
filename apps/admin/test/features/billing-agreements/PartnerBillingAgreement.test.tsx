import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnerBillingSetupCard } from '@/features/partners/components/PartnerBillingSetupCard';

vi.unmock('@/hooks/use-translations');
const state = vi.hoisted(() => ({ http: vi.fn(), permissions: [] as string[] }));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: state.http }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    Link: ({
        to,
        params,
        children
    }: {
        to: string;
        params: { agreementId: string };
        children: ReactNode;
    }) => <a href={to.replace('$agreementId', params.agreementId)}>{children}</a>
}));
beforeEach(() => {
    state.http.mockReset();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
});

describe('A6.28 Partner coverage before setup', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const preview = {
        partner: { id, name: 'Partner' },
        ownerUserId: id,
        owner: { name: 'Owner', email: 'owner@example.test' },
        agreement: null,
        options: [
            {
                billingOptionId: id,
                planVersionId: id,
                planName: 'Partner plan',
                planSlug: 'partner-plan',
                cycle: 'monthly',
                amountMinor: 120000,
                currency: 'ARS',
                paymentMethods: ['CARD']
            }
        ],
        effect: 'Creates a subscription pending authorization: a manual one opens its first installment, a card one returns the Mercado Pago authorization link.'
    };
    function mount(staleTime = 60000) {
        render(
            <QueryClientProvider
                client={
                    new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } })
                }
            >
                <PartnerBillingSetupCard partnerId={id} />
            </QueryClientProvider>
        );
    }
    it.each([
        false,
        true
    ])('retains the one-use link after reread failure=%s with real setup hooks', async (fails) => {
        state.permissions = [
            PermissionEnum.PARTNER_CONFIGURE_BILLING,
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
        ];
        let posts = 0;
        let rereads = 0;
        state.http.mockImplementation(async ({ init }: { init: RequestInit }) => {
            if (init.method === 'POST') {
                posts++;
                return Response.json({
                    success: true,
                    data: {
                        paymentMethod: 'CARD',
                        subscriptionId: id,
                        manualPaymentId: null,
                        periodStart: null,
                        checkoutUrl: 'https://example.test/one-use',
                        authorizationWindowEndsAt: '2027-02-01T00:00:00Z',
                        created: true
                    }
                });
            }
            if (posts) {
                rereads++;
                await new Promise((resolve) => setTimeout(resolve, 30));
                if (fails) throw new Error('Read unavailable');
            }
            return Response.json({ success: true, data: preview });
        });
        mount();
        fireEvent.click(await screen.findByRole('button', { name: 'Configurar plan y pago' }));
        fireEvent.click(await screen.findByRole('radio'));
        fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Agreed setup' } });
        fireEvent.click(screen.getByRole('button', { name: 'Revisar' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByDisplayValue('https://example.test/one-use')).toBeVisible();
        expect(posts).toBe(1);
        expect(rereads).toBeGreaterThan(0);
    });
    it('requires explicit null coverage, not an absent historic agreement field', async () => {
        state.permissions = [
            PermissionEnum.PARTNER_CONFIGURE_BILLING,
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
        ];
        const { agreement: _agreement, ...historic } = preview;
        state.http.mockResolvedValue(Response.json({ success: true, data: historic }));
        mount();
        await waitFor(() => expect(state.http).toHaveBeenCalled());
        await screen.findByText('No hay una suscripción manual configurada.');
        expect(screen.queryByRole('button', { name: 'Configurar plan y pago' })).toBeNull();
    });
    it('keeps the empty state for inspectors without setup permission', async () => {
        state.permissions = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        mount();
        expect(await screen.findByText('No hay una suscripción manual configurada.')).toBeVisible();
        expect(state.http).not.toHaveBeenCalled();
    });
    it.each([true, false])('shows coverage and gates the link by manage=%s', async (manage) => {
        state.permissions = [
            PermissionEnum.PARTNER_CONFIGURE_BILLING,
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
            ...(manage ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS] : [])
        ];
        const agreementId = '11111111-1111-4111-8111-111111111111';
        state.http.mockResolvedValue(
            Response.json({
                success: true,
                data: {
                    partner: { id: agreementId, name: 'Partner' },
                    ownerUserId: agreementId,
                    owner: { name: 'Owner', email: 'owner@example.test' },
                    options: [],
                    agreement: { agreementId },
                    effect: 'Creates a subscription pending authorization: a manual one opens its first installment, a card one returns the Mercado Pago authorization link.'
                }
            })
        );
        render(
            <QueryClientProvider client={new QueryClient()}>
                <PartnerBillingSetupCard partnerId={agreementId} />
            </QueryClientProvider>
        );
        expect(screen.queryByRole('button', { name: 'Configurar plan y pago' })).toBeNull();
        expect(await screen.findByText('Este Partner está cubierto por un acuerdo.')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Configurar plan y pago' })).toBeNull();
        if (manage)
            expect(screen.getByRole('link', { name: 'Ver acuerdo' })).toHaveAttribute(
                'href',
                `/clientes/acuerdos/${agreementId}`
            );
        else expect(screen.queryByRole('link', { name: 'Ver acuerdo' })).toBeNull();
        expect(state.http.mock.calls[0]?.[0].url).toContain(
            `/api/v1/admin/partners/${agreementId}/billing-setup`
        );
    });
});
