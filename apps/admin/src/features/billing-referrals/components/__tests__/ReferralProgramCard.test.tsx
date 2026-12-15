import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReferralProgramCard } from '../ReferralProgramCard';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es-AR',
        t: (key: string) =>
            key
                .split('.')
                .slice(1)
                .reduce((value: any, part) => value?.[part], es)
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const program = {
    rewardMonths: 1,
    holdDays: 30,
    annualCapMonths: 6,
    cookieDays: 30,
    enabled: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    updatedBy: null
};

function renderCard() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <ReferralProgramCard />
        </QueryClientProvider>
    );
}

describe('HOS-3059 ReferralProgramCard', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockImplementation(async ({ method }: { method?: string }) => ({
            data: { data: method === 'PATCH' ? { ...program, holdDays: 0 } : program }
        }));
    });

    it('loads the stored values into the form', async () => {
        renderCard();
        expect(await screen.findByTestId('referral-program-holdDays')).toHaveValue(30);
        expect(screen.getByTestId('referral-program-rewardMonths')).toHaveValue(1);
        expect(screen.getByTestId('referral-program-enabled')).toBeChecked();
    });

    it('rejects an invalid number client-side and sends nothing', async () => {
        renderCard();
        fireEvent.change(await screen.findByTestId('referral-program-rewardMonths'), {
            target: { value: '0' }
        });
        fireEvent.click(screen.getByTestId('referral-program-save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Revisá los valores');
        expect(fetchApi.mock.calls.filter(([arg]) => arg.method === 'PATCH')).toHaveLength(0);
    });

    it('allows a hold of 0 days and PATCHes the validated numbers', async () => {
        renderCard();
        fireEvent.change(await screen.findByTestId('referral-program-holdDays'), {
            target: { value: '0' }
        });
        fireEvent.click(screen.getByTestId('referral-program-save'));
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'PATCH',
                    path: '/api/v1/admin/billing/referrals/program',
                    body: {
                        rewardMonths: 1,
                        holdDays: 0,
                        annualCapMonths: 6,
                        cookieDays: 30,
                        enabled: true
                    }
                })
            )
        );
    });
});
