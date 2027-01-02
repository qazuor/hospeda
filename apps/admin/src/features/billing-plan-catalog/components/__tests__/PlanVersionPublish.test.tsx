import es from '@repo/i18n/locales/es/admin-billing.json';
import type { AdminCatalogPlan } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors/api-error';
import { PlanCatalogScreen } from '../PlanCatalogScreen';
import { PlanVersionForm } from '../PlanVersionForm';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => ['MAINTENANCE_MODE_WRITE']
}));
vi.mock('@/hooks/use-translations', async () => {
    const { createTranslationMock } = await import('./translation-mock');
    return { useTranslations: createTranslationMock };
});
const plan: AdminCatalogPlan = {
    planId: '11111111-1111-4111-8111-111111111111',
    slug: 'plus',
    name: 'Plus',
    description: null,
    pricingOrder: 1,
    role: null,
    currentVersion: {
        versionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        rank: 4,
        sellable: true,
        trialDays: 14,
        graceDays: 2,
        allowsPause: true,
        inheritsTouristVip: false,
        cycles: ['monthly'],
        prices: [{ cycle: 'monthly', amount: 3_500_000 }],
        entitlements: [{ key: 'publish_accommodations' }],
        limits: []
    }
} as const;
const preview = {
    planId: plan.planId,
    vertical: 'accommodation',
    role: null,
    sellable: true,
    currentVersionId: plan.currentVersion?.versionId ?? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    anchoredCustomers: 1,
    changes: [],
    prices: [
        { cycle: 'monthly', previousAmount: 3_500_000, newAmount: 4_000_000 },
        { cycle: 'annual', previousAmount: 35_000_000, newAmount: null }
    ],
    message: 'Sin cambios.'
};
const published = {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    planId: plan.planId,
    vertical: 'accommodation',
    rank: 4,
    sellable: true,
    current: true,
    trialDays: 14,
    graceDays: 2,
    allowsPause: true,
    inheritsTouristVip: false,
    createdAt: '2026-01-01T00:00:00.000Z'
};
function renderNode(node: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

describe('TEST:1704:16 PlanVersionPublish', () => {
    beforeEach(() => {
        fetchApi.mockImplementation(({ path }: { path: string }) => {
            if (path.endsWith('/preview')) return Promise.resolve({ data: { data: preview } });
            if (path.endsWith('/versions')) return Promise.resolve({ data: { data: published } });
            return Promise.resolve({
                data: { data: { vertical: 'accommodation', plans: [plan] } }
            });
        });
    });
    it('publishes the reviewed content with confirmed and refreshes the catalog', async () => {
        renderNode(<PlanCatalogScreen />);
        await screen.findByTestId(`plan-row-${plan.planId}`);
        fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.actions.publish }));
        const texts = es.planCatalogEditor;
        fireEvent.change(
            screen.getByLabelText(texts.form.cyclePrice.replace('{cycle}', texts.cycles.monthly)),
            { target: { value: '4000000' } }
        );
        fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.form.review }));
        await screen.findByTestId(`plan-version-review-${plan.planId}`);
        // HOS-4516: the review shows each price before and after, also one that goes away.
        const prices = screen.getByTestId('plan-version-review-prices');
        expect(prices).toHaveTextContent(/Mensual.*35\.000,00.*40\.000,00/);
        expect(prices).toHaveTextContent(/Anual.*350\.000,00.*Sin precio/);
        fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.review.confirm }));
        expect(await screen.findByRole('status')).toHaveTextContent(
            es.planCatalogEditor.published.replace('{name}', plan.name)
        );
        expect(screen.queryByText(new RegExp(published.id))).not.toBeInTheDocument();
        expect(fetchApi.mock.calls[1][0]).toEqual({
            path: `/api/v1/admin/plan-catalog/plans/${plan.planId}/versions/preview`,
            method: 'POST',
            body: {
                rank: 4,
                sellable: true,
                trialDays: 14,
                graceDays: 2,
                allowsPause: true,
                inheritsTouristVip: false,
                entitlements: [{ key: 'publish_accommodations' }],
                limits: [],
                cycles: ['monthly'],
                prices: [{ cycle: 'monthly', amount: 4_000_000 }]
            }
        });
        expect(fetchApi.mock.calls[2][0]).toEqual({
            path: `/api/v1/admin/plan-catalog/plans/${plan.planId}/versions`,
            method: 'POST',
            body: {
                rank: 4,
                sellable: true,
                trialDays: 14,
                graceDays: 2,
                allowsPause: true,
                inheritsTouristVip: false,
                entitlements: [{ key: 'publish_accommodations' }],
                limits: [],
                cycles: ['monthly'],
                prices: [{ cycle: 'monthly', amount: 4_000_000 }],
                confirmed: true
            }
        });
        expect(
            fetchApi.mock.calls.filter(
                ([request]) =>
                    request.path === '/api/v1/admin/plan-catalog/plans?vertical=accommodation'
            )
        ).toHaveLength(2);
    });
    it('returns to the draft without losing edits', async () => {
        renderNode(
            <PlanVersionForm
                plan={plan}
                onCancel={vi.fn()}
                onPublished={vi.fn()}
            />
        );
        fireEvent.change(screen.getByLabelText(es.planCatalogEditor.columns.graceDays), {
            target: { value: '6' }
        });
        fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.form.review }));
        await screen.findByTestId(`plan-version-review-${plan.planId}`);
        fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.review.back }));
        expect(screen.getByLabelText(es.planCatalogEditor.columns.graceDays)).toHaveValue(6);
    });
    it('shows a publish rejection after one request and does not retry', async () => {
        fetchApi.mockImplementation(({ path }: { path: string }) =>
            path.endsWith('/preview')
                ? Promise.resolve({ data: { data: preview } })
                : Promise.reject(
                      new ApiError(
                          'rank repetido entre las versiones vendibles y vigentes de la vertical',
                          { status: 400 }
                      )
                  )
        );
        renderNode(
            <PlanVersionForm
                plan={plan}
                onCancel={vi.fn()}
                onPublished={vi.fn()}
            />
        );
        fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.form.review }));
        await screen.findByTestId(`plan-version-review-${plan.planId}`);
        fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.review.confirm }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'rank repetido entre las versiones vendibles y vigentes de la vertical'
        );
        expect(
            fetchApi.mock.calls.filter(([request]) => request.path.endsWith('/versions'))
        ).toHaveLength(1);
    });
});
