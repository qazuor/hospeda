import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnerBillingSetupCard } from '@/features/partners/components/PartnerBillingSetupCard';

vi.unmock('@/hooks/use-translations');
const state = vi.hoisted(() => ({ http: vi.fn(), permissions: [] as string[] }));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: state.http }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/features/partners/hooks/usePartnerManualPayments', () => ({
    usePartnerManualPayments: () => ({
        subscription: null,
        installments: [],
        register: { isPending: false },
        isLoading: false,
        isError: false
    })
}));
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
