import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors/api-error';
import { ReferralProgramCard } from '../ReferralProgramCard';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es-AR',
        t: (key: string, params?: Record<string, unknown>) => {
            const text = key
                .split('.')
                .slice(1)
                .reduce((value: any, part) => value?.[part], es) as string;
            return Object.entries(params ?? {}).reduce(
                (result, [name, value]) => result.replaceAll(`{{${name}}}`, String(value)),
                text
            );
        }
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

    it('allows a hold of 0 days and PATCHes only the changed field with expectedUpdatedAt', async () => {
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
                    body: { holdDays: 0, expectedUpdatedAt: program.updatedAt }
                })
            )
        );
    });

    it('refuses to save when nothing changed', async () => {
        renderCard();
        await screen.findByTestId('referral-program-holdDays');
        fireEvent.click(screen.getByTestId('referral-program-save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('No hay cambios');
        expect(fetchApi.mock.calls.filter(([arg]) => arg.method === 'PATCH')).toHaveLength(0);
    });

    it('rejects a cap below the reward months client-side', async () => {
        renderCard();
        fireEvent.change(await screen.findByTestId('referral-program-rewardMonths'), {
            target: { value: '7' }
        });
        fireEvent.click(screen.getByTestId('referral-program-save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Revisá los valores');
        expect(fetchApi.mock.calls.filter(([arg]) => arg.method === 'PATCH')).toHaveLength(0);
    });

    it('shows the stale message on a 409 and reloads the current values', async () => {
        const fresh = { ...program, holdDays: 10, updatedAt: '2026-12-02T00:00:00.000Z' };
        let reads = 0;
        fetchApi.mockImplementation(async ({ method }: { method?: string }) => {
            if (method === 'PATCH') {
                throw new ApiError('conflict', {
                    status: 409,
                    body: { error: { reason: 'REFERRAL_PROGRAM_STALE' } }
                });
            }
            reads += 1;
            return { data: { data: reads === 1 ? program : fresh } };
        });
        renderCard();
        fireEvent.change(await screen.findByTestId('referral-program-cookieDays'), {
            target: { value: '45' }
        });
        fireEvent.click(screen.getByTestId('referral-program-save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Otro admin cambió');
        await waitFor(() =>
            expect(screen.getByTestId('referral-program-holdDays')).toHaveValue(10)
        );
        expect(screen.getByTestId('referral-program-cookieDays')).toHaveValue(30);
    });
});
