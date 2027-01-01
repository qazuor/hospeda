import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrivatePlanDialog } from '@/features/billing-agreements/components/private-plan/PrivatePlanDialog';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { ADDON, BASE, options, PLAN, privatePlan, VERSION } from './private-plan-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
const save = async () => {
    fireEvent.click(screen.getByLabelText(/Confirmo la publicación/));
    await act(async () =>
        fireEvent.submit(
            screen.getByRole('button', { name: 'Publicar plan' }).closest('form') as HTMLFormElement
        )
    );
};
beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    http.mockReset();
    http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) => {
        if (init.method === 'POST') return response({ planId: PLAN, planVersionId: VERSION });
        if (url.includes('/options?')) return response(options);
        return response({ plans: [privatePlan] });
    });
});
describe('private plan dialog', () => {
    it('creates using agreement-only reads and sends own values, not the displayed total', async () => {
        const saved = vi.fn();
        renderWithProviders(
            <PrivatePlanDialog
                vertical={privatePlan.vertical}
                onClose={vi.fn()}
                onSaved={saved}
            />
        );
        await screen.findByLabelText('Nombre del plan');
        fireEvent.change(screen.getByLabelText('Nombre del plan'), {
            target: { value: 'Negociado' }
        });
        fireEvent.change(screen.getByLabelText('Identificador del plan'), {
            target: { value: 'negociado' }
        });
        fireEvent.change(screen.getByLabelText('Plan base'), { target: { value: BASE } });
        fireEvent.click(screen.getByLabelText('Veinte fotos'));
        fireEvent.change(screen.getByLabelText('Cantidad de Veinte fotos'), {
            target: { value: '2' }
        });
        expect(screen.getByText(/Fotos por ficha de Comer y salir: 50/)).toBeVisible();
        fireEvent.click(screen.getByLabelText('Destacado'));
        expect(screen.queryByLabelText('Cantidad de Destacado')).toBeNull();
        await save();
        await waitFor(() => expect(saved).toHaveBeenCalledOnce());
        const write = http.mock.calls.find(([input]) => input.init.method === 'POST')?.[0];
        expect(JSON.parse(write.init.body)).toMatchObject({
            limits: [{ key: 'max_photos_per_venue', value: 10 }],
            complements: expect.arrayContaining([{ addonVersionId: ADDON, quantity: 2 }])
        });
        expect(
            http.mock.calls.every(([input]) => input.url.includes('/agreements/private-plans'))
        ).toBe(true);
        expect(screen.queryByLabelText(/Trial/i)).toBeNull();
    });
    it('publishes unchanged values once and warns about retained keys when dropping a complement', async () => {
        renderWithProviders(
            <PrivatePlanDialog
                vertical={privatePlan.vertical}
                plan={privatePlan}
                onClose={vi.fn()}
                onSaved={vi.fn()}
            />
        );
        await screen.findByLabelText('Veinte fotos');
        expect(screen.getByText(/Fotos por ficha de Comer y salir: 50/)).toBeVisible();
        fireEvent.click(screen.getByLabelText('Destacado'));
        expect(screen.getByText(/estos beneficios quedan en el plan/)).toBeVisible();
        await save();
        const write = http.mock.calls.find(([input]) => input.init.method === 'POST')?.[0];
        expect(write.url).toContain(`/${PLAN}/versions`);
        expect(JSON.parse(write.init.body)).toMatchObject({
            basePlanVersionId: VERSION,
            limits: [{ key: 'max_photos_per_venue', value: 10 }],
            entitlements: [{ key: 'featured_listing', planQuota: null }]
        });
    });
    it.each([
        ['PRIVATE_PLAN_SLUG_TAKEN', undefined, /Ya hay un plan privado/],
        ['PRIVATE_PLAN_CONCURRENT_PUBLISH', undefined, /Otra persona publicó/],
        ['PRIVATE_PLAN_BASE_VERTICAL_MISMATCH', undefined, /misma vertical/],
        ['PRIVATE_PLAN_BASE_HAS_ROLE', undefined, /rol especial/],
        ['PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE', 'QUANTITY_NOT_ALLOWED', /una sola unidad/],
        ['PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE', 'MISSING_CAPABILITY', /función necesaria/]
    ])('shows the server refusal %s %s', async (reason, why, text) => {
        const saved = vi.fn();
        http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) =>
            init.method === 'POST'
                ? new Response(JSON.stringify({ error: { reason, details: { why } } }), {
                      status: 422
                  })
                : response(url.includes('/options?') ? options : { plans: [privatePlan] })
        );
        renderWithProviders(
            <PrivatePlanDialog
                vertical={privatePlan.vertical}
                plan={privatePlan}
                onClose={vi.fn()}
                onSaved={saved}
            />
        );
        await screen.findByLabelText('Veinte fotos');
        await save();
        expect(await screen.findByText(text)).toBeVisible();
        expect(saved).not.toHaveBeenCalled();
    });
});
