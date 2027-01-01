import { PermissionEnum } from '@repo/schemas';
import { fireEvent, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/catalogo/alojamientos/$id_.reviews';
import { Route as Queue } from '@/routes/_authed/pendientes/resenas';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({ permissions: [] as string[], request: vi.fn(), search: {} }));
vi.unmock('@/hooks/use-translations');
const id = '5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d11';
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => mocks.permissions }));
vi.mock('@/features/accommodations/components/AccommodationSubTabLayout', () => ({
    AccommodationSubTabLayout: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/features/accommodations/components/AccommodationReviewRepliesSection', () => ({
    AccommodationReviewRepliesSection: () => null
}));
vi.mock('@/features/accommodations/hooks/useAccommodationQuery', () => ({
    useAccommodationQuery: () => ({ data: { name: 'Posada' } })
}));
vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi: mocks.request
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    createFileRoute: () => (options: object) => ({
        options,
        useSearch: () => mocks.search,
        useParams: () => ({ id }),
        useNavigate: () => vi.fn(),
        useRouteContext: () => ({ reviewPermissions: mocks.permissions })
    }),
    Link: ({
        to,
        search,
        children
    }: {
        to: string;
        search?: Record<string, string>;
        children: ReactNode;
    }) => <a href={search ? `${to}?${new URLSearchParams(search)}` : to}>{children}</a>
}));

it('opens the accommodation queue with all states and replaces an approved decision with a rejection', async () => {
    const Page = Route.options.component;
    const QueuePage = Queue.options.component;
    if (!Page || !QueuePage) throw new Error('Missing review routes');
    mocks.permissions = [PermissionEnum.ACCESS_API_ADMIN];
    const view = renderWithProviders(<Page />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    mocks.permissions.push(
        PermissionEnum.ACCOMMODATION_REVIEW_VIEW,
        PermissionEnum.ACCOMMODATION_REVIEW_MODERATE
    );
    view.rerender(<Page />);
    const link = screen.getByRole('link', { name: 'Ver todas las reseñas' });
    expect(link).toHaveAttribute(
        'href',
        `/pendientes/resenas?tipo=alojamientos&estado=todas&accommodationId=${id}&page=1`
    );
    const url = new URL((link as HTMLAnchorElement).href);
    mocks.search = {
        ...Object.fromEntries(url.searchParams),
        page: Number(url.searchParams.get('page'))
    };

    const approved = {
        id,
        title: 'Reseña existente',
        moderationState: 'APPROVED',
        accommodationId: id,
        averageRating: 4,
        createdAt: '2026-01-02T22:00:00Z'
    };
    const response = (row: object) => ({
        data: { items: [row], pagination: { total: 1, pageSize: 20 } }
    });
    mocks.request
        .mockResolvedValueOnce(response(approved))
        .mockResolvedValueOnce({})
        .mockResolvedValue(response({ ...approved, moderationState: 'REJECTED' }));
    view.rerender(<QueuePage />);
    const card = await screen.findByRole('listitem');
    fireEvent.click(within(card).getByRole('button', { name: /^Rechazar/ }));
    const input = within(await screen.findByRole('dialog')).getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Motivo válido' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(await screen.findByText('Rechazada')).toBeInTheDocument();
    expect(mocks.request).toHaveBeenCalledWith(
        expect.objectContaining({
            path: `/api/v1/admin/accommodations/reviews/${id}/moderate`,
            body: { decision: 'REJECTED', expectedState: 'APPROVED', reason: 'Motivo válido' }
        })
    );
    expect(mocks.request).toHaveBeenLastCalledWith(
        expect.objectContaining({
            path: `/api/v1/admin/accommodations/reviews?page=1&pageSize=20&sort=createdAt%3Aasc&accommodationId=${id}`
        })
    );
});
