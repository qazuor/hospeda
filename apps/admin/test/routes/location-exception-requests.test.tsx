import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/platform/location-exception-requests/index';
import { mountListRoute } from '../features/mount-list-route';

vi.unmock('@tanstack/react-router');

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>
}));

const PATH = '/platform/location-exception-requests';
const tab = (vertical: string) =>
    screen.findByRole('button', {
        name: `admin-pages.locationExceptionRequests.verticals.${vertical}`
    });
const lastPath = () => String(fetchApi.mock.calls.at(-1)?.[0].path);

function mount(search: string) {
    const { component: Page, validateSearch } = Route.options;
    if (!Page || typeof validateSearch !== 'function') throw new Error('Missing route options');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return mountListRoute({
        path: `${PATH}/`,
        url: `${PATH}${search}`,
        component: () => (
            <QueryClientProvider client={client}>
                <Page />
            </QueryClientProvider>
        ),
        validateSearch
    });
}

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockResolvedValue({
        data: { success: true, data: { items: [], total: 0, page: 1, pageSize: 20 } }
    });
});

it.each([
    ['?vertical=venues', 'venues'],
    ['?vertical=accommodations', 'accommodations'],
    ['?vertical=experiences', 'accommodations'],
    ['', 'accommodations']
])('opens "%s" on %s', async (search, vertical) => {
    mount(search);
    expect(await tab(vertical)).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(lastPath()).toContain(`/admin/${vertical}/`));
});

it('puts the chosen vertical in the address', async () => {
    const history = mount('');
    fireEvent.click(await tab('venues'));
    await waitFor(() => expect(history.location.search).toBe('?vertical=venues'));
    expect(await tab('venues')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(lastPath()).toContain('/admin/venues/'));
});
