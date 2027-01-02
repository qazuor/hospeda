import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingPlanChangeScreen } from '@/features/billing-plan-change/components/BillingPlanChangeScreen';
import { planChangeOptionsPath } from '@/features/billing-plan-change/hooks/useBillingPlanChange';
import {
    currentId,
    id,
    inspection,
    nothingToChoose,
    option,
    press,
    targetId
} from './plan-change-screen.fixtures';

const fetchApi = vi.fn();
vi.mock('@/lib/api/client', () => ({ fetchApi: (...args: unknown[]) => fetchApi(...args) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN]
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock(
    '@/hooks/use-translations',
    async () => (await import('./translations-mock')).translationsMock
);
beforeEach(() => {
    fetchApi.mockReset();
});

describe('AC-14.15 regression: what does not involve complexes or hotels reads as before', () => {
    const commonDowngrade =
        'Confirmá el cambio de Cliente Uno: de Profesional a Básico. Se aplica al cierre del ciclo, el 01/12/2026. El nuevo monto ya rige en Mercado Pago desde que confirmás.Próximo cobro: $\u00a0200,00';

    it.each([
        ['accommodation', 'DOWN', 'PERIOD_END', commonDowngrade],
        ['venue', 'DOWN', 'PERIOD_END', commonDowngrade],
        ['experience', 'DOWN', 'PERIOD_END', commonDowngrade],
        [
            'accommodation',
            'UP',
            'IMMEDIATE',
            `Confirmá el cambio de Cliente Uno: de Profesional a Básico. ${es.subscriptionPlanChange.previewNeedsCheckout}Próximo cobro: $\u00a0200,00`
        ]
    ] as const)('%s %s', async (vertical, direction, timing, text) => {
        fetchApi.mockImplementation(({ path }: { path: string }) => {
            if (path === planChangeOptionsPath(id))
                return Promise.resolve({
                    data: {
                        data: {
                            subscriptionId: id,
                            vertical,
                            nextChargeAt: '2026-12-01T03:00:00.000Z',
                            currentCycle: 'monthly',
                            options: [
                                { ...option(currentId, 'Professional', true), timing: null },
                                {
                                    ...option(
                                        targetId,
                                        'Basic',
                                        false,
                                        'owner-basico',
                                        20000,
                                        direction
                                    ),
                                    timing
                                }
                            ]
                        }
                    }
                });
            if (path.includes('/plan-change-preview'))
                return Promise.resolve({ data: { ...nothingToChoose, listingsToUnpublish: 2 } });
            return Promise.resolve({ data: { data: inspection } });
        });
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <BillingPlanChangeScreen subscriptionId={id} />
            </QueryClientProvider>
        );
        await screen.findByText('Cliente: Cliente Uno');
        fireEvent.change(screen.getByLabelText(es.subscriptionPlanChange.destination), {
            target: { value: targetId }
        });
        await press(es.subscriptionPlanChange.review);
        expect(screen.getByTestId('billing-plan-change-confirmation').textContent).toBe(text);
        expect(screen.queryByRole('checkbox')).toBeNull();
    });
});
