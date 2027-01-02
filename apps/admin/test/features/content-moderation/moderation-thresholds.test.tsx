/**
 * The moderation thresholds screen against the answers of the real API (HOS-3966): only the
 * HTTP layer is a double, so the method and the envelope of each call count.
 */
import { PermissionEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { Route } from '@/routes/_authed/plataforma/moderacion/umbrales';
import { setFieldErrors } from '../../helpers/captured-form';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { expectNoUnhandledRejection } from '../../helpers/unhandled-rejection';
import { mountListRoute } from '../mount-list-route';

vi.unmock('@tanstack/react-router');
vi.mock('@tanstack/react-form', async (importActual) => {
    const { captureForms } = await import('../../helpers/captured-form');
    return captureForms({ library: await importActual() });
});

const { adminFetch } = vi.hoisted(() => ({ adminFetch: vi.fn() }));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch }));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { readonly children: React.ReactNode }) => children
}));
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasPermission: (permission: PermissionEnum) =>
        permission === PermissionEnum.MODERATION_THRESHOLD_UPDATE
}));

const row = {
    id: '00000000-0000-4000-8000-000000000001',
    context: 'default',
    pending: 0.4,
    reject: 0.8
};
const LIST = '/api/v1/admin/content-moderation/thresholds';

beforeEach(() => {
    adminFetch.mockReset();
    adminFetch.mockImplementation(
        async ({ url, init }: { readonly url: string; readonly init?: RequestInit }) => {
            const { pathname, searchParams } = new URL(url, 'https://example.test');
            const method = init?.method ?? 'GET';
            const ok = (data: unknown) => Response.json({ success: true, data });
            if (method === 'GET' && pathname === `${LIST}/resolved`) {
                const context = searchParams.get('context');
                return ok({ context, pending: 0.4, reject: 0.8, source: 'default-row' });
            }
            if (method === 'GET' && pathname === LIST) {
                return ok({
                    items: [row],
                    pagination: { page: 1, pageSize: 100, total: 1, totalPages: 1 }
                });
            }
            if (method === 'PATCH' && pathname === `${LIST}/${row.id}`) {
                return ok({ ...row, ...JSON.parse(String(init?.body)) });
            }
            return Response.json(
                { success: false, error: { code: 'NOT_FOUND', message: 'Route not found' } },
                { status: 404 }
            );
        }
    );
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing thresholds page');
    const client = createTestQueryClient();
    mountListRoute({
        path: '/plataforma/moderacion/umbrales',
        url: '/plataforma/moderacion/umbrales',
        validateSearch: () => ({}),
        component: () => (
            <QueryClientProvider client={client}>
                <ToastProvider>
                    <Page />
                </ToastProvider>
            </QueryClientProvider>
        )
    });
});

const writes = () =>
    adminFetch.mock.calls
        .map(([call]) => call)
        .filter(({ init }) => init?.method && init.method !== 'GET')
        .map(({ url, init }) => ({
            method: init.method,
            path: new URL(url, 'https://example.test').pathname,
            body: JSON.parse(String(init.body))
        }));

it('shows the threshold in force for each context', async () => {
    expect((await screen.findAllByText('0.400')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('0.800').length).toBeGreaterThan(0);
});

it('reports a failed PATCH once and keeps the edited threshold available for retry', async () => {
    const respond = adminFetch.getMockImplementation();
    adminFetch.mockImplementation(async (input) => {
        if (input.init?.method === 'PATCH') throw new Error('Raw API error');
        return respond?.(input);
    });
    await screen.findAllByText('0.400');
    const input = screen.getByRole('spinbutton', { name: /pend|revis/i });
    const button = screen.getByRole('button', { name: /guardar|actions.save/i });
    const message = /No se pudo actualizar el umbral|thresholds.messages.updateError/;
    fireEvent.change(input, { target: { value: '0.5' } });
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    await expectNoUnhandledRejection(async () => {
        fireEvent.click(button);
        expect(await screen.findAllByText(message)).toHaveLength(1);
    });
    expect(writes()).toEqual([
        { method: 'PATCH', path: `${LIST}/${row.id}`, body: { pending: 0.5, reject: 0.8 } }
    ]);
    expect(input).toHaveValue(0.5);
    expect(button).toBeEnabled();
    expect(screen.queryByText('Raw API error')).not.toBeInTheDocument();
});

it('focuses the refused threshold and sends nothing', async () => {
    await screen.findAllByText('0.400');
    const pending = screen.getByRole('spinbutton', { name: /pend|revis/i });
    fireEvent.change(pending, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /guardar|actions.save/i }));
    expect(await screen.findByRole('alert')).toBeVisible();
    await waitFor(() => expect(pending).toHaveFocus());
    expect(pending).toHaveAttribute('aria-invalid', 'true');
    expect(writes()).toEqual([]);
});

it('saves an edited threshold on the route the API has', async () => {
    await screen.findAllByText('0.400');
    const pending = screen.getByRole('spinbutton', { name: /pend|revis/i });
    fireEvent.change(pending, { target: { value: '0.5' } });
    const form = pending.closest('form');
    if (!form) throw new Error('Missing form');
    fireEvent.submit(form);
    await waitFor(() =>
        expect(writes()).toEqual([
            { method: 'PATCH', path: `${LIST}/${row.id}`, body: { pending: 0.5, reject: 0.8 } }
        ])
    );
});

it.each([
    'pending',
    'reject'
])('reads every error of the %s threshold (HOS-4281)', async (field) => {
    await screen.findAllByText('0.400');
    setFieldErrors({ field, onChange: { message: 'Fuera de rango' }, onBlur: 'Falta el valor' });
    const input = document.getElementById(field);
    expect(input?.parentElement).toHaveTextContent('Fuera de rango, Falta el valor');
    expect(document.body).not.toHaveTextContent('[object Object]');
});
