import { PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CommandPalette } from '@/components/search/CommandPalette';
import { commandPaletteStore } from '@/components/search/command-palette-store';
import { useEntitySearch } from '@/components/search/useEntitySearch';
import type { AdminFetchInput } from '@/lib/api/admin-fetch';
import { renderWithProviders } from '../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({
    fetch: vi.fn(),
    navigate: vi.fn(),
    permissions: [] as PermissionEnum[]
}));
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: mocks.fetch }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ navigate: mocks.navigate }) }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => mocks.permissions }));

const id = '5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d11';
const email = 'private-search@example.test';
const user = { id, slug: 'lucia', email, displayName: 'Lucía' };
const permissions = [
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.USER_READ_ALL,
    PermissionEnum.ACCOMMODATION_VIEW_OWN,
    PermissionEnum.VENUE_VIEW_ALL,
    PermissionEnum.EXPERIENCE_VIEW_ALL
];

function page(items: readonly unknown[]) {
    return Response.json({
        success: true,
        data: { items, pagination: { page: 1, pageSize: 5, total: items.length, totalPages: 1 } }
    });
}

function Probe({ text }: { text: string }) {
    useEntitySearch({ text, open: true, permissions: mocks.permissions });
    return null;
}

function search(text: string) {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
}

beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://example.test');
    mocks.fetch.mockReset();
    mocks.navigate.mockClear();
    mocks.permissions = permissions;
    commandPaletteStore.close();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

it('requires two trimmed characters and waits 250 ms, aborting when the query is cleared', async () => {
    vi.useFakeTimers();
    mocks.permissions = [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.USER_READ_ALL];
    mocks.fetch.mockImplementation(() => new Promise(() => undefined));
    const view = renderWithProviders(<Probe text=" a " />);
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(mocks.fetch).not.toHaveBeenCalled();
    view.rerender(<Probe text={email} />);
    await act(async () => vi.advanceTimersByTimeAsync(249));
    expect(mocks.fetch).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const { init, url } = mocks.fetch.mock.calls[0]?.[0] as AdminFetchInput;
    expect(new URL(url).searchParams.get('search')).toBe(email);
    view.rerender(<Probe text="" />);
    expect(init?.signal?.aborted).toBe(true);
});

it('finds and opens an email match even if the name differs, with at most five results', async () => {
    mocks.permissions = [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.USER_READ_ALL];
    mocks.fetch.mockImplementation(() =>
        page([
            user,
            ...Array.from({ length: 5 }, (_, index) => ({
                ...user,
                id: `5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d2${index}`,
                displayName: `Persona ${index}`
            }))
        ])
    );
    const view = renderWithProviders(<CommandPalette />);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    search(email);
    fireEvent.click(await screen.findByRole('option', { name: 'Lucía' }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/clientes/usuarios/$id', params: { id } });
    expect(new URL(mocks.fetch.mock.calls[0]?.[0].url).searchParams.get('pageSize')).toBe('5');
    expect(
        view.queryClient.getQueriesData({
            queryKey: ['command-palette-entities', 'users', email]
        })[0]?.[1]
    ).toHaveLength(5);
    view.unmount();
    expect(view.queryClient.getQueriesData({ queryKey: ['command-palette-entities'] })).toEqual([]);
});

it('shows all three listing groups independently when the users response fails validation', async () => {
    const listings: Record<string, string> = {
        accommodations: 'Posada',
        venues: 'Bodegón',
        experiences: 'Paseo'
    };
    mocks.fetch.mockImplementation(({ url }: AdminFetchInput) => {
        const route = new URL(url);
        expect(Object.fromEntries(route.searchParams)).toEqual({ search: 'po', pageSize: '5' });
        const collection = route.pathname.split('/').at(-1) ?? '';
        const name = listings[collection];
        return name ? page([{ id, name }]) : page([{ name: 'Wrong user shape' }]);
    });
    renderWithProviders(<CommandPalette />);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    search('po');
    expect(await screen.findByText('No pudimos buscar en usuarios')).toBeInTheDocument();
    for (const [group, name] of [
        ['Alojamientos', 'Posada'],
        ['Locales', 'Bodegón'],
        ['Experiencias', 'Paseo']
    ] as const) {
        expect(
            within(screen.getByRole('group', { name: group })).getByRole('option', { name })
        ).toBeInTheDocument();
    }
});

it('never requests a source without its list permission', async () => {
    mocks.permissions = [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.EXPERIENCE_VIEW_ALL];
    mocks.fetch.mockImplementation(() => page([{ id, name: 'Paseo' }]));
    renderWithProviders(<Probe text="pa" />);
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
    expect(new URL(mocks.fetch.mock.calls[0]?.[0].url).pathname).toBe('/api/v1/admin/experiences');
});
