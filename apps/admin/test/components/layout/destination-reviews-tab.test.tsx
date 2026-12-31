import { PermissionEnum } from '@repo/schemas';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ReviewsCell } from '@/components/entity-list/ReviewsCell';
import { destinationTabs, PageTabs } from '@/components/layout/PageTabs';
import { renderWithProviders } from '../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({ permissions: [] as string[], request: vi.fn() }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => mocks.permissions }));
vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi: mocks.request
}));
const id = '5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d11';
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    useLocation: () => ({ pathname: `/catalogo/destinos/${id}` }),
    Link: ({
        to,
        search,
        children,
        role
    }: {
        to: string;
        search?: Record<string, string>;
        children: ReactNode;
        role?: string;
    }) => (
        <a
            href={search ? `${to}?${new URLSearchParams(search)}` : to}
            role={role}
        >
            {children}
        </a>
    )
}));

it('links the destination tab and count dialog to all reviews of the same destination only with read permission', () => {
    mocks.permissions = [PermissionEnum.ACCESS_API_ADMIN];
    const tabs = () => (
        <PageTabs
            tabs={destinationTabs}
            basePath={`/catalogo/destinos/${id}`}
            entityId={id}
        />
    );
    const view = render(tabs());
    expect(screen.queryByRole('tab', { name: 'Reseñas' })).not.toBeInTheDocument();

    mocks.permissions.push(PermissionEnum.DESTINATION_REVIEW_VIEW);
    view.rerender(tabs());
    const expected = `/pendientes/resenas?tipo=destinos&estado=todas&destinationId=${id}&page=1`;
    expect(screen.getByRole('tab', { name: 'Reseñas' })).toHaveAttribute('href', expected);
    mocks.request.mockResolvedValue({ data: { items: [] } });
    renderWithProviders(
        <ReviewsCell
            entityId={id}
            entityName="Colón"
            count={3}
            reviewsPath="/api/v1/admin/destinations/reviews"
            idParamName="destinationId"
            queryKeyPrefix="destination-reviews"
        />
    );
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    expect(screen.getByRole('link', { name: 'Ver todas las reseñas' })).toHaveAttribute(
        'href',
        expected
    );
});
