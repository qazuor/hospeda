import es from '@repo/i18n/locales/es/admin-billing.json';
import { VerticalEnum } from '@repo/schemas';
import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AddonVersionForm } from '@/features/billing-addon-catalog/AddonVersionForm';
import { CreateAddonDialog } from '@/features/billing-addon-catalog/CreateAddonDialog';
import { PlanVersionForm } from '@/features/billing-plan-catalog/components/PlanVersionForm';
import { fetchApi } from '@/lib/api/client';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

it('blocks a plan version with an empty rank and retains it after a failed preview', async () => {
    vi.mocked(fetchApi).mockReset().mockRejectedValue(new Error('offline'));
    renderWithProviders(
        <PlanVersionForm
            plan={{
                planId: '39d39cd5-fa54-4c9e-b4f2-b6943b770ed1',
                slug: 'plan',
                name: 'Plan',
                description: null,
                pricingOrder: 0,
                role: null,
                currentVersion: null
            }}
            onCancel={vi.fn()}
            onPublished={vi.fn()}
        />
    );
    const rank = screen.getByLabelText(es.planCatalogEditor.columns.rank);
    const submit = screen.getByRole('button', { name: es.planCatalogEditor.form.review });
    fireEvent.change(rank, { target: { value: '' } });
    fireEvent.click(submit);
    expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
    expect(rank).toHaveFocus();
    expect(fetchApi).not.toHaveBeenCalled();
    fireEvent.change(rank, { target: { value: '45' } });
    fireEvent.click(submit);
    expect(await screen.findByText(es.planCatalogEditor.errors.generic)).toBeVisible();
    expect(rank).toHaveValue(45);
    expect(submit).toBeEnabled();
});

it('blocks an addon with an empty price and keeps the exact centavos after a failed create', async () => {
    vi.mocked(fetchApi).mockReset().mockRejectedValue(new Error('offline'));
    renderWithProviders(
        <CreateAddonDialog
            open
            onOpenChange={vi.fn()}
            onCreated={vi.fn()}
        />
    );
    const copy = es.addonCatalogEditor;
    fireEvent.change(screen.getByLabelText(copy.slug), { target: { value: 'new-addon' } });
    fireEvent.change(screen.getByLabelText(copy.name), { target: { value: 'New addon' } });
    const price = screen.getByLabelText(copy.price);
    const submit = screen.getByTestId('addon-create-submit');
    fireEvent.click(submit);
    expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
    expect(price).toHaveFocus();
    expect(fetchApi).not.toHaveBeenCalled();
    fireEvent.change(price, { target: { value: '1500000' } });
    fireEvent.click(submit);
    expect(await screen.findByText(copy.genericError)).toBeVisible();
    expect(price).toHaveValue(1500000);
    expect(submit).toBeEnabled();
});

it('blocks a zero addon version price and retains a valid draft after a failed create', async () => {
    vi.mocked(fetchApi).mockReset().mockRejectedValue(new Error('offline'));
    const addonId = '39d39cd5-fa54-4c9e-b4f2-b6943b770ed1';
    const versionId = '39d39cd5-fa54-4c9e-b4f2-b6943b770ed2';
    renderWithProviders(
        <AddonVersionForm
            addon={{
                id: addonId,
                slug: 'addon',
                name: 'Addon',
                description: null,
                versions: [
                    {
                        id: versionId,
                        addonId,
                        validity: 'WHILE_SUBSCRIPTION_ALIVE',
                        validityDays: null,
                        scopeType: 'VERTICAL_SUBSCRIPTION',
                        entitlements: [],
                        limits: [],
                        liveInstances: 0
                    }
                ],
                product: {
                    id: addonId,
                    versionId,
                    price: 100,
                    currency: 'ARS',
                    chargeKind: 'PERIODICO',
                    cycle: 'monthly',
                    compatibleVerticals: [VerticalEnum.ACCOMMODATION]
                }
            }}
            onCancel={vi.fn()}
            onPublished={vi.fn()}
        />
    );
    const copy = es.addonCatalogEditor;
    const price = screen.getByLabelText(copy.price);
    const submit = screen.getByTestId('addon-version-preview');
    fireEvent.change(price, { target: { value: '0' } });
    fireEvent.click(submit);
    expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
    expect(price).toHaveFocus();
    expect(fetchApi).not.toHaveBeenCalled();
    fireEvent.change(price, { target: { value: '1500000' } });
    fireEvent.click(submit);
    expect(await screen.findByText(copy.genericError)).toBeVisible();
    expect(price).toHaveValue(1500000);
    expect(submit).toBeEnabled();
});
