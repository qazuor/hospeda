import es from '@repo/i18n/locales/es/admin-billing.json';
import { ENTITLEMENT_KEY_DEFINITIONS, LIMIT_KEY_DEFINITIONS, VerticalEnum } from '@repo/schemas';
import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AddonVersionForm } from '@/features/billing-addon-catalog/AddonVersionForm';
import { CreateAddonDialog } from '@/features/billing-addon-catalog/CreateAddonDialog';
import type { CatalogAddon } from '@/features/billing-addon-catalog/lib/addon-version-draft';
import { CreatePlanDialog } from '@/features/billing-plan-catalog/components/CreatePlanDialog';
import { PlanVersionForm } from '@/features/billing-plan-catalog/components/PlanVersionForm';
import { fetchApi } from '@/lib/api/client';
import { expectErrorLinks, fieldRejection } from '../../helpers/form-error-links';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

it('links all editable plan creation fields', async () => {
    const paths = ['slug', 'name', 'description', 'pricingOrder', 'role'];
    vi.mocked(fetchApi).mockReset().mockRejectedValue(fieldRejection(paths));
    renderWithProviders(
        <CreatePlanDialog
            open
            vertical={VerticalEnum.ACCOMMODATION}
            onOpenChange={vi.fn()}
            onCreated={vi.fn()}
        />
    );
    const copy = es.planCatalogEditor.createPlan;
    fireEvent.change(document.querySelector('input[name="slug"]') as HTMLInputElement, {
        target: { value: 'new-plan' }
    });
    fireEvent.change(document.querySelector('input[name="name"]') as HTMLInputElement, {
        target: { value: 'New Plan' }
    });
    fireEvent.click(screen.getByRole('button', { name: copy.submit }));
    await expectErrorLinks(paths);
});

const catalogAddon: CatalogAddon = {
    id: '39d39cd5-fa54-4c9e-b4f2-b6943b770ed1',
    slug: 'addon',
    name: 'Addon',
    description: null,
    versions: [
        {
            id: '39d39cd5-fa54-4c9e-b4f2-b6943b770ed2',
            addonId: '39d39cd5-fa54-4c9e-b4f2-b6943b770ed1',
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'VERTICAL_SUBSCRIPTION',
            entitlements: [],
            limits: [],
            liveInstances: 0
        }
    ],
    product: {
        id: '39d39cd5-fa54-4c9e-b4f2-b6943b770ed3',
        versionId: '39d39cd5-fa54-4c9e-b4f2-b6943b770ed2',
        price: 100,
        currency: 'ARS',
        chargeKind: 'PERIODICO',
        cycle: 'monthly',
        compatibleVerticals: [VerticalEnum.ACCOMMODATION]
    }
};

it.each([
    'create',
    'version'
] as const)('links every editable add-on %s field and dynamic row', async (mode) => {
    const create = mode === 'create';
    const fields = [
        'scopeType',
        'validity',
        'validityDays',
        'entitlements[1]',
        'limits[1].key',
        'limits[1].value',
        'price'
    ];
    const paths = create
        ? [
              'slug',
              'name',
              'description',
              'verticals',
              'chargeKind',
              'cycle',
              ...fields.map((path) => `version.${path}`)
          ]
        : fields;
    const wirePaths = paths.map((path) =>
        path
            .replace(/\[1\]/g, '.0')
            .replace(/^version\.(?!price)/, 'firstVersion.')
            .replace(/^version\.price$/, 'price')
            .replace(/^verticals$/, 'compatibleVerticals.0')
    );
    vi.mocked(fetchApi).mockReset().mockRejectedValue(fieldRejection(wirePaths));
    const copy = es.addonCatalogEditor;
    renderWithProviders(
        create ? (
            <CreateAddonDialog
                open
                onOpenChange={vi.fn()}
                onCreated={vi.fn()}
            />
        ) : (
            <AddonVersionForm
                addon={catalogAddon}
                onCancel={vi.fn()}
                onPublished={vi.fn()}
            />
        )
    );
    const change = (label: string, value: string) =>
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
    if (create) {
        change(copy.slug, 'new-addon');
        change(copy.name, 'New addon');
    }
    change(copy.validity, 'FIXED_DAYS');
    change(copy.validityDays, '30');
    change(copy.price, '1500049');
    fireEvent.click(screen.getByRole('button', { name: copy.addEntitlement }));
    fireEvent.click(screen.getByRole('button', { name: copy.addLimit }));
    fireEvent.click(screen.getByRole('button', { name: copy.addEntitlement }));
    fireEvent.click(screen.getByRole('button', { name: copy.addLimit }));
    change(`${copy.entitlementKey} 2`, 'featured');
    change(`${copy.limitKey} 2`, 'quota');
    change(`${copy.limitValue} 2`, '5');
    fireEvent.click(screen.getByTestId(create ? 'addon-create-submit' : 'addon-version-preview'));
    await expectErrorLinks(paths);
});

it('links all editable plan version errors, including dynamic key rows', async () => {
    const paths = [
        'rank',
        'trialDays',
        'graceDays',
        'sellable',
        'allowsPause',
        'inheritsTouristVip',
        'cycles',
        'prices.monthly',
        'entitlements[0].key',
        'entitlements[0].planQuota',
        'entitlements[0].trialQuota',
        'limits[0].key',
        'limits[0].value'
    ];
    vi.mocked(fetchApi)
        .mockReset()
        .mockRejectedValue(fieldRejection(paths.map((path) => path.replace(/\[(\d+)\]/g, '.$1'))));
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
    const copy = es.planCatalogEditor.form;
    fireEvent.click(screen.getByRole('button', { name: copy.addEntitlement }));
    fireEvent.click(screen.getByRole('button', { name: copy.addLimit }));
    const [entitlement, limit] = screen.getAllByLabelText(copy.key);
    fireEvent.change(entitlement, { target: { value: ENTITLEMENT_KEY_DEFINITIONS[0].key } });
    fireEvent.change(limit, { target: { value: LIMIT_KEY_DEFINITIONS[0].key } });
    fireEvent.change(screen.getByLabelText(copy.value), { target: { value: '5' } });
    const cycle = document.querySelector<HTMLInputElement>('input[name="cycles"]');
    expect(cycle).not.toBeNull();
    if (cycle && !cycle.checked) fireEvent.click(cycle);
    const price = document.querySelector('input[name="prices.monthly"]');
    expect(price).not.toBeNull();
    if (price) fireEvent.change(price, { target: { value: '1500049' } });
    fireEvent.click(screen.getByRole('button', { name: copy.review }));
    await expectErrorLinks(paths);
});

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
