import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/plataforma/moderacion/umbrales';
import { renderWithProviders } from '../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({ list: vi.fn(), refetch: vi.fn(), fetch: vi.fn() }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/features/content-moderation/hooks/useModerationThresholdQuery', () => ({
    useModerationThresholdsList: mocks.list,
    useUpdateModerationThreshold: () => ({})
}));
vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi: mocks.fetch
}));

beforeEach(() => vi.resetAllMocks());

function mount() {
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing thresholds page');
    renderWithProviders(<Page />);
}

it('reports a failed list and lets the user retry', () => {
    mocks.list.mockReturnValue({ isError: true, refetch: mocks.refetch });
    mount();
    expect(screen.getByRole('alert')).toHaveTextContent(/umbrales/i);
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
});

it('labels each requested context even when it inherits the default row', async () => {
    mocks.list.mockReturnValue({
        data: { data: [{ id: 'default', context: 'default', pending: 0.5, reject: 0.8 }] }
    });
    mocks.fetch.mockResolvedValue({
        data: { data: { context: 'default', pending: 0.5, reject: 0.8, source: 'default-row' } }
    });
    mount();
    for (const label of ['Mensaje', 'Reseña', 'Reseña de alojamiento', 'Reseña de destino']) {
        expect(await screen.findByText(label)).toBeVisible();
    }
    expect(screen.queryByText(/\[MISSING:/)).not.toBeInTheDocument();
});

it('keeps the form and its edits when a background reload fails', () => {
    const loaded = {
        data: { data: [{ id: 'default', context: 'default', pending: 0.5, reject: 0.8 }] }
    };
    mocks.list.mockReturnValue({ ...loaded, isError: true, refetch: mocks.refetch });
    mocks.fetch.mockReturnValue(new Promise(() => undefined));
    mount();
    expect(screen.getAllByRole('spinbutton').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
});
