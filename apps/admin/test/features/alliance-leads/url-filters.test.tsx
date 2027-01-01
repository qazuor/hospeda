import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/clientes/aliados/contactos';
import { mountListRoute } from '../mount-list-route';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: request }));
vi.unmock('@tanstack/react-router');
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));

const path = '/clientes/aliados/contactos/';
const paramsFor = (path: string) => new URL(path, 'https://fixture.example').searchParams;
const latestParams = () => Object.fromEntries(paramsFor(request.mock.lastCall?.[0].path ?? ''));

beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    request.mockReset().mockImplementation(async ({ path }: { path: string }) => ({
        data: {
            data: {
                items: [],
                pagination: { page: Number(paramsFor(path).get('page')), total: 40, totalPages: 2 }
            }
        }
    }));
});
afterEach(() => vi.restoreAllMocks());

function mount(url: string) {
    const client = new QueryClient();
    const Page = Route.options.component!;
    const { validateSearch } = Route.options;
    if (typeof validateSearch !== 'function') throw new Error('Missing route search validator');
    const history = mountListRoute({
        path,
        url,
        validateSearch,
        component: () => (
            <QueryClientProvider client={client}>
                <Page />
            </QueryClientProvider>
        )
    });
    return { client, history };
}

it('loads unresolved directly from the address without mixing it with a status', async () => {
    mount(`${path}?unresolved=true`);
    expect(
        await screen.findByLabelText('admin-entities.allianceLeads.filter.statusLabel')
    ).toHaveValue('unresolved');
    await waitFor(() =>
        expect(latestParams()).toEqual({ page: '1', pageSize: '20', unresolved: 'true' })
    );
});

it('keeps the type and the same inbox when switching filters or going back, and resets pagination', async () => {
    const { client, history } = mount(path);
    const kind = await screen.findByLabelText('admin-entities.allianceLeads.filter.kindLabel');
    const status = screen.getByLabelText('admin-entities.allianceLeads.filter.statusLabel');
    const next = async () =>
        fireEvent.click(
            await screen.findByRole('button', {
                name: 'admin-entities.allianceLeads.pagination.next'
            })
        );
    fireEvent.change(kind, { target: { value: 'partner' } });
    await waitFor(() => expect(latestParams()).toMatchObject({ page: '1', kind: 'partner' }));
    await next();
    await waitFor(() => expect(latestParams()).toMatchObject({ page: '2', kind: 'partner' }));

    fireEvent.change(status, { target: { value: 'unresolved' } });
    await waitFor(() =>
        expect(latestParams()).toEqual({
            page: '1',
            pageSize: '20',
            kind: 'partner',
            unresolved: 'true'
        })
    );
    expect(history.location.search).toBe('?unresolved=true');
    expect(kind).toHaveValue('partner');
    expect(kind).toBeInTheDocument();

    fireEvent.change(status, { target: { value: 'reviewing' } });
    await waitFor(() =>
        expect(latestParams()).toEqual({
            page: '1',
            pageSize: '20',
            kind: 'partner',
            status: 'reviewing'
        })
    );
    expect(history.location.search).toBe('?status=reviewing');
    await next();
    await waitFor(() => expect(latestParams()).toMatchObject({ page: '2', status: 'reviewing' }));

    request.mockClear();
    client.removeQueries({ type: 'inactive' });
    await act(async () => history.back());
    await waitFor(() =>
        expect(latestParams()).toEqual({
            page: '1',
            pageSize: '20',
            kind: 'partner',
            unresolved: 'true'
        })
    );
    expect(status).toHaveValue('unresolved');
    expect(history.location.search).toBe('?unresolved=true');
    expect(request.mock.calls.map(([input]) => paramsFor(input.path).get('page'))).toEqual(['1']);
});
