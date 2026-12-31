import es from '@repo/i18n/locales/es/admin-billing.json';
import type { AdminCatalogPlan } from '@repo/schemas';
import { ENTITLEMENT_KEY_DEFINITIONS } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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
    family: null,
    currentVersion: {
        versionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        rank: 4,
        sellable: true,
        trialDays: 14,
        graceDays: 2,
        allowsPause: true,
        inheritsTouristVip: true,
        cycles: ['monthly', 'annual'],
        prices: [
            { cycle: 'monthly', amount: 3_500_000 },
            { cycle: 'annual', amount: 35_000_000 }
        ],
        entitlements: [{ key: 'ai_search', planQuota: 50, trialQuota: 5 }],
        limits: [{ key: 'max_accommodations', value: 8 }]
    }
} as const;
function renderForm(data: AdminCatalogPlan = plan) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <PlanVersionForm
                plan={data}
                onCancel={vi.fn()}
                onPublished={vi.fn()}
            />
        </QueryClientProvider>
    );
}

describe('TEST:1704:14 PlanVersionForm', () => {
    it('preloads the current version fields, cycles, keys and quotas', () => {
        renderForm();
        expect(screen.getByLabelText(es.planCatalogEditor.columns.rank)).toHaveValue(4);
        expect(screen.getByLabelText(es.planCatalogEditor.columns.trialDays)).toHaveValue(14);
        expect(screen.getByLabelText(es.planCatalogEditor.form.planQuota)).toHaveValue('50');
        expect(screen.getByLabelText(es.planCatalogEditor.form.trialQuota)).toHaveValue('5');
        expect(screen.getByLabelText(es.planCatalogEditor.cycles.monthly)).toBeChecked();
        expect(screen.getByLabelText(es.planCatalogEditor.cycles.annual)).toBeChecked();
        expect(screen.getByTestId(`plan-version-form-${plan.planId}`)).toHaveTextContent(
            'ai_search (50 / 5)'
        );
    });
    it('uses the base draft and supports adding and removing a limit row', () => {
        renderForm({ ...plan, currentVersion: null });
        expect(screen.getByLabelText(es.planCatalogEditor.columns.rank)).toHaveValue(0);
        expect(screen.getByText(es.planCatalogEditor.noCurrentVersion)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.form.addLimit }));
        const fieldset = screen
            .getByText(es.planCatalogEditor.form.limitsLegend)
            .closest('fieldset');
        expect(fieldset).not.toBeNull();
        const selects = within(fieldset as HTMLElement).getAllByRole('combobox');
        expect(selects).toHaveLength(1);
        fireEvent.click(
            within(fieldset as HTMLElement).getByRole('button', {
                name: es.planCatalogEditor.form.remove
            })
        );
        expect(
            within(fieldset as HTMLElement).getByRole('button', {
                name: es.planCatalogEditor.form.addLimit
            })
        ).toBeInTheDocument();
    });
    it('locks entitlement additions on trial plans and offers sorted catalog keys', () => {
        const trial = renderForm({ ...plan, role: 'trial', currentVersion: null });
        expect(screen.getByText(es.planCatalogEditor.form.trialNote)).toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: es.planCatalogEditor.form.addEntitlement })
        ).toBeDisabled();
        trial.unmount();
        renderForm();
        fireEvent.click(
            screen.getByRole('button', { name: es.planCatalogEditor.form.addEntitlement })
        );
        const select = screen.getAllByLabelText(
            es.planCatalogEditor.form.key
        )[0] as HTMLSelectElement;
        expect(
            Array.from(select.options)
                .slice(1)
                .map((option) => option.value)
        ).toEqual(
            [...ENTITLEMENT_KEY_DEFINITIONS]
                .map(({ key }) => key)
                .sort((a, b) => a.localeCompare(b))
        );
    });
});

describe('HOS-4280 PlanVersionForm sends every edited field', () => {
    it('sends numbers, booleans, cycles, entitlements and limits to the preview', async () => {
        // Arrange
        fetchApi.mockReset();
        fetchApi.mockRejectedValue(new Error('stop at the preview'));
        renderForm();
        const change = (label: string, value: string) =>
            fireEvent.change(screen.getByLabelText(label), { target: { value } });
        const { columns, cycles, form } = es.planCatalogEditor;
        // Act
        change(columns.rank, '7');
        change(columns.trialDays, '21');
        change(columns.graceDays, '3');
        fireEvent.click(screen.getByLabelText(columns.sellable));
        fireEvent.click(screen.getByLabelText(columns.allowsPause));
        fireEvent.click(screen.getByLabelText(columns.inheritsTouristVip));
        fireEvent.click(screen.getByLabelText(cycles.annual));
        change(form.planQuota, '80');
        change(form.trialQuota, '8');
        change(form.value, '12');
        fireEvent.click(screen.getByRole('button', { name: form.review }));
        // Assert
        await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
        expect(fetchApi.mock.calls[0]?.[0]).toEqual({
            path: `/api/v1/admin/plan-catalog/plans/${plan.planId}/versions/preview`,
            method: 'POST',
            body: {
                rank: 7,
                sellable: false,
                trialDays: 21,
                graceDays: 3,
                allowsPause: false,
                inheritsTouristVip: false,
                cycles: ['monthly'],
                prices: [{ cycle: 'monthly', amount: 3_500_000 }],
                entitlements: [{ key: 'ai_search', planQuota: 80, trialQuota: 8 }],
                limits: [{ key: 'max_accommodations', value: 12 }]
            }
        });
    });
});

describe('HOS-4516 PlanVersionForm publishes the price of each cycle', () => {
    const texts = es.planCatalogEditor;
    const priceOf = (cycle: 'monthly' | 'quarterly') =>
        texts.form.cyclePrice.replace('{cycle}', texts.cycles[cycle]);

    it('starts from the current prices, shows them in pesos and sends the edited one', async () => {
        fetchApi.mockReset();
        fetchApi.mockRejectedValue(new Error('stop at the preview'));
        renderForm();
        expect(screen.getByLabelText(priceOf('monthly'))).toHaveValue(3_500_000);
        expect(screen.getByTestId('cycle-price-hint-monthly')).toHaveTextContent('35.000,00');

        fireEvent.change(screen.getByLabelText(priceOf('monthly')), {
            target: { value: '4000000' }
        });
        fireEvent.click(screen.getByRole('button', { name: texts.form.review }));

        await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
        expect(fetchApi.mock.calls[0]?.[0].body.prices).toEqual([
            { cycle: 'monthly', amount: 4_000_000 },
            { cycle: 'annual', amount: 35_000_000 }
        ]);
    });

    it('does not ask for the review while a checked cycle has no price', async () => {
        fetchApi.mockReset();
        renderForm();
        fireEvent.click(screen.getByLabelText(texts.cycles.quarterly));
        expect(screen.getByLabelText(priceOf('quarterly'))).toHaveValue(null);

        fireEvent.click(screen.getByRole('button', { name: texts.form.review }));

        expect(await screen.findByRole('alert')).toHaveTextContent(texts.errors.missingPrice);
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('asks no price for a plan that is never sold', () => {
        renderForm({ ...plan, role: 'trial' });
        expect(screen.queryByLabelText(priceOf('monthly'))).not.toBeInTheDocument();
    });
});
