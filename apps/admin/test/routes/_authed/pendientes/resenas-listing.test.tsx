import { PermissionEnum } from '@repo/schemas';
import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/pendientes/resenas';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({ request: vi.fn(), navigate: vi.fn(), search: {} }));
vi.unmock('@/hooks/use-translations');
const permissions = [
    PermissionEnum.VENUE_MODERATE_REVIEW,
    PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
    PermissionEnum.VENUE_VIEW_ALL,
    PermissionEnum.EXPERIENCE_VIEW_ALL
];

vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi: mocks.request
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    createFileRoute: () => (options: object) => ({
        options,
        useSearch: () => mocks.search,
        useNavigate: () => mocks.navigate,
        useRouteContext: () => ({ reviewPermissions: permissions })
    })
}));

const id = '5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d11';

it.each([
    {
        tipo: 'locales',
        other: 'experiencias',
        path: 'comer-y-salir',
        collection: 'venues',
        entity: 'venue'
    },
    {
        tipo: 'experiencias',
        other: 'locales',
        path: 'experiencias',
        collection: 'experiences',
        entity: 'experience'
    }
] as const)('loads $tipo from the URL and keeps oldest-first status filtering across pages', async ({
    tipo,
    other,
    path,
    collection,
    entity
}) => {
    const validate = Route.options.validateSearch;
    if (typeof validate !== 'function') throw new Error('Missing review search validator');
    const pageSearch = (page: number) => validate({ tipo, page });
    mocks.request.mockReset().mockImplementation(({ schema, path: requestPath }) => {
        const params = new URL(requestPath, 'https://example.test').searchParams;
        return {
            data: schema.parse({
                items: [
                    {
                        id,
                        [`${entity}Id`]: id,
                        [entity]: { name: 'Ficha' },
                        content: `Reseña ${params.get('page')}`,
                        averageRating: 4,
                        createdAt: '2026-01-02T22:00:00Z',
                        moderationState: 'PENDING',
                        user: { displayName: 'Lucía' }
                    }
                ],
                pagination: {
                    page: Number(params.get('page')),
                    pageSize: 20,
                    total: 33,
                    totalPages: 2
                }
            })
        };
    });
    mocks.search = pageSearch(1);
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing review queue');
    const view = renderWithProviders(<Page />);
    expect(await screen.findByText('Reseña 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ficha' })).toHaveAttribute(
        'href',
        `/catalogo/${path}/${id}`
    );
    expect(screen.getByText('33 reseñas')).toBeInTheDocument();
    expect(screen.getByText('Lucía')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Aprobar/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^Rechazar/ })).toBeEnabled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de reseña' }), {
        target: { value: other }
    });
    expect(mocks.navigate).toHaveBeenLastCalledWith({
        search: expect.objectContaining({ tipo: other, page: 1 })
    });
    mocks.search = pageSearch(2);
    view.rerender(<Page />);
    expect(await screen.findByText('Reseña 2')).toBeInTheDocument();
    for (const page of [1, 2]) {
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                path: `/api/v1/admin/${collection}/reviews?page=${page}&pageSize=20&sort=createdAt%3Aasc&status=PENDING`
            })
        );
    }
});
