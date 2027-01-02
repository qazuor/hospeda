import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors/api-error';
import { PlanCatalogScreen } from '../PlanCatalogScreen';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => ['MAINTENANCE_MODE_WRITE']
}));
vi.mock('@/hooks/use-translations', async () => {
    const { createTranslationMock } = await import('./translation-mock');
    return { useTranslations: createTranslationMock };
});
function renderScreen() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <PlanCatalogScreen />
        </QueryClientProvider>
    );
}
function openDialog() {
    fireEvent.click(screen.getByRole('button', { name: es.planCatalogEditor.actions.createPlan }));
}
function fillPlan({ role = '', slug = 'new-plan' } = {}) {
    fireEvent.change(screen.getByLabelText(es.planCatalogEditor.createPlan.slug), {
        target: { value: slug }
    });
    fireEvent.change(screen.getByLabelText(es.planCatalogEditor.createPlan.name), {
        target: { value: 'Nuevo plan' }
    });
    if (role)
        fireEvent.change(screen.getByLabelText(es.planCatalogEditor.createPlan.role), {
            target: { value: role }
        });
}

describe('TEST:1704:17 CreatePlanDialog', () => {
    beforeEach(() =>
        fetchApi.mockResolvedValue({ data: { data: { vertical: 'accommodation', plans: [] } } })
    );
    it('sends the selected vertical without empty optional fields and announces creation', async () => {
        renderScreen();
        await screen.findByText(es.planCatalogEditor.empty);
        openDialog();
        fillPlan();
        fireEvent.click(
            screen.getByRole('button', { name: es.planCatalogEditor.createPlan.submit })
        );
        expect(await screen.findByRole('status')).toHaveTextContent(
            es.planCatalogEditor.createPlan.created
        );
        expect(fetchApi.mock.calls[1][0]).toEqual({
            path: '/api/v1/admin/plan-catalog/plans',
            method: 'POST',
            body: { vertical: 'accommodation', slug: 'new-plan', name: 'Nuevo plan' }
        });
    });
    it('includes an explicit floor role', async () => {
        renderScreen();
        await screen.findByText(es.planCatalogEditor.empty);
        openDialog();
        fillPlan({ role: 'floor' });
        fireEvent.click(
            screen.getByRole('button', { name: es.planCatalogEditor.createPlan.submit })
        );
        await screen.findByRole('status');
        expect(fetchApi.mock.calls.find(([request]) => request.method === 'POST')?.[0]).toEqual({
            path: '/api/v1/admin/plan-catalog/plans',
            method: 'POST',
            body: { vertical: 'accommodation', slug: 'new-plan', name: 'Nuevo plan', role: 'floor' }
        });
    });
    it('sends the description and the pricing order as a number (HOS-4280)', async () => {
        fetchApi.mockClear();
        renderScreen();
        await screen.findByText(es.planCatalogEditor.empty);
        openDialog();
        fillPlan({ role: 'trial' });
        for (const [label, value] of [
            [es.planCatalogEditor.createPlan.description, '  Para empezar  '],
            [es.planCatalogEditor.createPlan.pricingOrder, '3']
        ] as const) {
            fireEvent.change(screen.getByLabelText(label), { target: { value } });
        }
        fireEvent.click(
            screen.getByRole('button', { name: es.planCatalogEditor.createPlan.submit })
        );
        await screen.findByRole('status');
        expect(
            fetchApi.mock.calls.find(([request]) => request.method === 'POST')?.[0].body
        ).toEqual({
            vertical: 'accommodation',
            slug: 'new-plan',
            name: 'Nuevo plan',
            description: 'Para empezar',
            pricingOrder: 3,
            role: 'trial'
        });
    });
    it('shows client validation and makes no create request for an empty slug', async () => {
        renderScreen();
        await screen.findByText(es.planCatalogEditor.empty);
        openDialog();
        fillPlan({ slug: '' });
        fireEvent.click(
            screen.getByRole('button', { name: es.planCatalogEditor.createPlan.submit })
        );
        const slug = document.getElementById('create-plan-slug');
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'admin-entities.formErrors.invalidValue'
        );
        expect(slug).toHaveAttribute('aria-invalid', 'true');
        expect(slug).toHaveAccessibleDescription('admin-entities.formErrors.invalidValue');
        expect(fetchApi.mock.calls.filter(([request]) => request.method === 'POST')).toHaveLength(
            0
        );
    });
    it.each([
        ['', 'Ya existe un plan con ese identificador. Elegí otro.'],
        ['floor', 'Ya existe un plan con ese identificador o con ese rol en esta vertical.']
    ])('says what a conflict can be for the role «%s» (HOS-4623)', async (role, text) => {
        fetchApi.mockImplementation(({ method }: { method?: string } = {}) =>
            method === 'POST'
                ? Promise.reject(
                      new ApiError('Slug is taken', {
                          status: 409,
                          body: { success: false, error: { code: 'ALREADY_EXISTS' } }
                      })
                  )
                : Promise.resolve({ data: { data: { vertical: 'accommodation', plans: [] } } })
        );
        renderScreen();
        await screen.findByText(es.planCatalogEditor.empty);
        openDialog();
        fillPlan({ role });
        fireEvent.click(
            screen.getByRole('button', { name: es.planCatalogEditor.createPlan.submit })
        );
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(text);
    });
});

describe('CreatePlanDialog Escape (HOS-3928)', () => {
    it('closes an untouched dialog and asks before dropping a draft', async () => {
        fetchApi.mockResolvedValue({ data: { data: { vertical: 'accommodation', plans: [] } } });
        renderScreen();
        await screen.findByText(es.planCatalogEditor.empty);
        openDialog();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        openDialog();
        fillPlan();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    });
});
