/**
 * HOS-4169 / AC-F2-7.1: the guest of the address reaches the request and can be dropped.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/pendientes/consultas';
import { mountListRoute } from '../mount-list-route';

vi.unmock('@tanstack/react-router');

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));

const GUEST_ID = '9c26f3ea-8d47-4f3e-9d1c-1f2b3c4d5e6f';

const lastRequest = () =>
    new URL(String(fetchApi.mock.calls.at(-1)?.[0].path), 'http://localhost').searchParams;

function mount(url: string) {
    const { component: Page, validateSearch } = Route.options;
    if (!Page || typeof validateSearch !== 'function') throw new Error('Missing route options');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return mountListRoute({
        path: '/pendientes/consultas/',
        url,
        component: () => (
            <QueryClientProvider client={client}>
                <Page />
            </QueryClientProvider>
        ),
        validateSearch: (search) =>
            validateSearch({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' })
    });
}

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockResolvedValue({
        data: {
            success: true,
            data: { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }
        }
    });
});

it('sends the guest of the address, and drops only that filter on request', async () => {
    const history = mount(
        `/pendientes/consultas?guestUserId=${GUEST_ID}&conversationStatus=OPEN&page=2`
    );
    const remove = await screen.findByRole('button', { name: 'admin-filters.person.remove' });
    expect(lastRequest().get('guestUserId')).toBe(GUEST_ID);
    expect(lastRequest().get('conversationStatus')).toBe('OPEN');

    fireEvent.click(remove);

    await waitFor(() => expect(lastRequest().has('guestUserId')).toBe(false));
    expect(lastRequest().get('conversationStatus')).toBe('OPEN');
    expect(lastRequest().get('page')).toBe('1');
    expect(history.location.search).not.toContain('guestUserId');
    expect(screen.queryByText('admin-filters.person.label')).toBeNull();
});

it('the button that clears every filter drops the guest too', async () => {
    const history = mount(`/pendientes/consultas?guestUserId=${GUEST_ID}`);

    fireEvent.click(await screen.findByRole('button', { name: 'conversations.filters.clear' }));

    await waitFor(() => expect(lastRequest().has('guestUserId')).toBe(false));
    expect(history.location.search).not.toContain('guestUserId');
});

it('ignores a guest that is not an id instead of answering an error', async () => {
    mount('/pendientes/consultas?guestUserId=guest%40example.test');

    await waitFor(() => expect(fetchApi).toHaveBeenCalled());
    expect(lastRequest().has('guestUserId')).toBe(false);
});
