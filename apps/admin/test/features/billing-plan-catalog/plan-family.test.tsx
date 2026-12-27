/** HOS-55 (AC-19.4): the category of a plan is chosen when it is created and only shown after. */
import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanCatalogScreen } from '@/features/billing-plan-catalog/components/PlanCatalogScreen';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => ['MAINTENANCE_MODE_WRITE']
}));
vi.mock('@/hooks/use-translations', async () => {
    const { createTranslationMock } = await import(
        '@/features/billing-plan-catalog/components/__tests__/translation-mock'
    );
    return { useTranslations: createTranslationMock };
});

const copy = es.planCatalogEditor;
const plan = (n: number, name: string, family: string | null, role: string | null = null) => ({
    planId: `${n}1111111-1111-4111-8111-111111111111`,
    slug: `plan-${n}`,
    name,
    description: null,
    pricingOrder: n,
    role,
    family,
    currentVersion: {
        versionId: `${n}aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
        rank: n,
        sellable: false,
        trialDays: 0,
        graceDays: 2,
        allowsPause: false,
        inheritsTouristVip: false,
        entitlements: [],
        limits: [],
        cycles: ['monthly']
    }
});

/** Pricing order on purpose different from the order of the groups. */
const PLANS = [
    plan(1, 'Prueba gratis', null, 'trial'),
    plan(2, 'Hotel Básico', 'HOTEL'),
    plan(3, 'Alojamiento Básico', 'SINGLE'),
    plan(4, 'Complejo Básico', 'COMPLEX'),
    plan(5, 'Alojamiento Pro', 'SINGLE')
];

async function renderScreen(vertical = 'accommodation') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <PlanCatalogScreen />
        </QueryClientProvider>
    );
    if (vertical !== 'accommodation')
        fireEvent.change(screen.getByTestId('plan-catalog-vertical'), {
            target: { value: vertical }
        });
    return screen.findByTestId('plan-catalog-table');
}

function openDialog() {
    fireEvent.click(screen.getByRole('button', { name: copy.actions.createPlan }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText(copy.createPlan.slug), { target: { value: 'nuevo' } });
    fireEvent.change(dialog.getByLabelText(copy.createPlan.name), { target: { value: 'Nuevo' } });
    return dialog;
}

const submit = (dialog: ReturnType<typeof openDialog>) =>
    fireEvent.click(dialog.getByRole('button', { name: copy.createPlan.submit }));

const created = () =>
    fetchApi.mock.calls.filter(([request]) => request.method === 'POST').map(([r]) => r.body);

describe('category of an accommodation plan (AC-19.4)', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            const vertical = path.split('vertical=')[1] ?? 'accommodation';
            const plans =
                vertical === 'accommodation' ? PLANS : [plan(6, 'Local Básico', null, null)];
            return { data: { data: { vertical, plans } } };
        });
    });

    it('does not save an accommodation plan without a category', async () => {
        await renderScreen();
        const dialog = openDialog();

        submit(dialog);

        expect(await dialog.findByRole('alert')).toHaveTextContent(copy.createPlan.familyRequired);
        expect(created()).toEqual([]);
    });

    it('offers the three categories in words and sends the chosen one', async () => {
        await renderScreen();
        const dialog = openDialog();
        const select = dialog.getByLabelText(copy.createPlan.family);

        expect(
            within(select)
                .getAllByRole('option')
                .map((option) => option.textContent)
        ).toEqual([copy.createPlan.familyPlaceholder, 'Alojamiento', 'Complejo', 'Hotel y hostel']);
        fireEvent.change(select, { target: { value: 'HOTEL' } });
        submit(dialog);

        await screen.findByRole('status');
        expect(created()).toEqual([
            { vertical: 'accommodation', slug: 'nuevo', name: 'Nuevo', family: 'HOTEL' }
        ]);
    });

    it('hides the category of a plan with a role and drops the one already chosen', async () => {
        await renderScreen();
        const dialog = openDialog();
        fireEvent.change(dialog.getByLabelText(copy.createPlan.family), {
            target: { value: 'HOTEL' }
        });

        fireEvent.change(dialog.getByLabelText(copy.createPlan.role), {
            target: { value: 'floor' }
        });

        expect(dialog.queryByLabelText(copy.createPlan.family)).not.toBeInTheDocument();
        submit(dialog);
        await screen.findByRole('status');
        expect(created()).toEqual([
            { vertical: 'accommodation', slug: 'nuevo', name: 'Nuevo', role: 'floor' }
        ]);
    });

    it('does not ask a plan of another vertical for a category', async () => {
        await renderScreen('venue');
        const dialog = openDialog();

        expect(dialog.queryByLabelText(copy.createPlan.family)).not.toBeInTheDocument();
        submit(dialog);

        await screen.findByRole('status');
        expect(created()).toEqual([{ vertical: 'venue', slug: 'nuevo', name: 'Nuevo' }]);
    });

    it('lists the plans grouped by category, with the plans that hold a role apart', async () => {
        const table = await renderScreen();

        const rows = within(table)
            .getAllByRole('row')
            .slice(1)
            .map((row) => row.firstElementChild?.textContent);
        expect(rows).toEqual([
            'Alojamiento',
            'Alojamiento Básico',
            'Alojamiento Pro',
            'Complejo',
            'Complejo Básico',
            'Hotel y hostel',
            'Hotel Básico',
            copy.roleGroup,
            'Prueba gratis'
        ]);
    });

    it('keeps the list of another vertical flat', async () => {
        const table = await renderScreen('venue');

        expect(within(table).getAllByRole('row')).toHaveLength(2);
    });

    it('shows the category of an existing plan without any control to change it', async () => {
        const table = await renderScreen();
        const row = screen.getByTestId(`plan-row-${PLANS[1]?.planId}`);

        expect(within(row).getByText('Hotel y hostel')).toBeInTheDocument();
        fireEvent.click(within(row).getByRole('button', { name: copy.actions.publish }));

        const editor = row.nextElementSibling as HTMLElement;
        expect(editor.firstElementChild).toHaveAttribute(
            'colspan',
            String(within(table).getAllByRole('columnheader').length - 4)
        );
        expect(within(editor).queryByText(copy.createPlan.family)).not.toBeInTheDocument();
        expect(within(editor).queryByLabelText(copy.createPlan.family)).not.toBeInTheDocument();
    });
});
