import { PermissionEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { Route } from '@/routes/_authed/pendientes/resenas';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({
    request: vi.fn(),
    navigate: vi.fn(),
    search: {},
    permissions: [] as string[]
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
        useNavigate: () => mocks.navigate,
        useRouteContext: () => ({ reviewPermissions: mocks.permissions })
    })
}));

const id = '5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d11';
const first = {
    id,
    title: 'Primera',
    content: 'Texto de la reseña',
    averageRating: 4,
    createdAt: '2026-01-01T00:00:00Z',
    moderationState: 'PENDING',
    user: { displayName: 'Lucía' },
    destinationId: id,
    destination: { name: 'Colón' }
};
const second = { ...first, id: '5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d12', title: 'Segunda' };
const list = (items: object[], total = items.length) => ({
    data: { items, pagination: { total, pageSize: 20 } }
});

function mount() {
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing review queue page');
    return renderWithProviders(<Page />);
}

describe('pending reviews', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.permissions = [
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.DESTINATION_REVIEW_VIEW,
            PermissionEnum.DESTINATION_REVIEW_MODERATE,
            PermissionEnum.ACCOMMODATION_REVIEW_VIEW,
            PermissionEnum.DESTINATION_VIEW_ALL,
            PermissionEnum.ACCOMMODATION_VIEW_ALL
        ];
        mocks.search = { tipo: 'destinos', estado: 'PENDING', page: 1 };
    });

    it('requests the oldest pending reviews and shows review details in API order', async () => {
        mocks.request.mockResolvedValue(list([first, second], 30));
        mount();
        await screen.findByText('Primera');
        expect(
            screen.getAllByRole('listitem').map((card) => card.getAttribute('aria-label'))
        ).toEqual(['Primera', 'Segunda']);
        expect(screen.getAllByText('Lucía')).toHaveLength(2);
        expect(screen.getAllByText('Texto de la reseña')).toHaveLength(2);
        expect(screen.getAllByRole('link', { name: 'Colón' })[0]).toHaveAttribute(
            'href',
            `/catalogo/destinos/${id}`
        );
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                path: '/api/v1/admin/destinations/reviews?page=1&pageSize=20&sort=createdAt%3Aasc&moderationState=PENDING'
            })
        );
    });

    it('shows the day the review was written in Argentina, not the UTC day', async () => {
        vi.stubEnv('TZ', 'America/Argentina/Buenos_Aires');
        mocks.request.mockResolvedValue(list([{ ...first, createdAt: '2026-01-02T01:30:00Z' }]));
        mount();
        expect(await screen.findByText('01/01/2026')).toBeInTheDocument();
        vi.unstubAllEnvs();
    });

    it('refreshes and moves focus after approval', async () => {
        mocks.request
            .mockResolvedValueOnce(list([first, second]))
            .mockResolvedValueOnce({})
            .mockResolvedValue(list([second]));
        mount();
        const approve = within(
            await screen.findByRole('listitem', { name: 'Primera' })
        ).getAllByRole('button')[0];
        approve?.focus();
        if (approve) fireEvent.click(approve);
        await waitFor(() => expect(screen.queryByText('Primera')).not.toBeInTheDocument());
        expect(screen.getByRole('listitem', { name: 'Segunda' })).toHaveFocus();
    });

    it('uses the accommodation type and filter from the URL with no write controls for read-only operators', async () => {
        mocks.search = { tipo: 'alojamientos', estado: 'APPROVED', page: 2, accommodationId: id };
        const { destinationId: _, ...withoutDestinationId } = first;
        mocks.request.mockResolvedValue(
            list(
                [
                    {
                        ...withoutDestinationId,
                        accommodationId: id,
                        accommodation: { name: 'Posada' }
                    }
                ],
                30
            )
        );
        mount();
        expect(await screen.findByRole('link', { name: 'Posada' })).toHaveAttribute(
            'href',
            `/catalogo/alojamientos/${id}`
        );
        expect(within(screen.getByRole('listitem')).queryByRole('button')).not.toBeInTheDocument();
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                path: expect.stringContaining(
                    `/api/v1/admin/accommodations/reviews?page=2&pageSize=20&sort=createdAt%3Aasc&moderationState=APPROVED&accommodationId=${id}`
                )
            })
        );
        const type = screen.getAllByRole('combobox')[0];
        if (type) fireEvent.change(type, { target: { value: 'destinos' } });
        expect(mocks.navigate).toHaveBeenCalledWith({
            search: expect.objectContaining({ tipo: 'destinos', estado: 'APPROVED', page: 1 })
        });
    });

    it('does not fetch an unreadable type', async () => {
        mocks.permissions = [
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.ACCOMMODATION_REVIEW_VIEW
        ];
        mount();
        expect(mocks.request).not.toHaveBeenCalled();
    });

    it('sends the displayed state even with all states selected and refreshes on conflict', async () => {
        mocks.search = { tipo: 'destinos', estado: 'todas', page: 1 };
        const approved = { ...first, moderationState: 'APPROVED' };
        mocks.request
            .mockResolvedValueOnce(list([approved]))
            .mockRejectedValueOnce(
                new ApiError('Conflict', {
                    status: 409,
                    body: {
                        success: false,
                        error: { code: 'CONFLICT', reason: 'MODERATION_ALREADY_RESOLVED' }
                    }
                })
            )
            .mockResolvedValue(list([]));
        mount();
        const card = await screen.findByRole('listitem');
        fireEvent.click(
            within(card).getByRole('button', { name: 'admin-pages.moderationDecision.rejectItem' })
        );
        const input = within(await screen.findByRole('dialog')).getByRole('textbox');
        fireEvent.change(input, { target: { value: 'Motivo válido' } });
        const form = input.closest('form');
        if (form) fireEvent.submit(form);
        await waitFor(() => expect(screen.queryByText('Primera')).not.toBeInTheDocument());
        expect(screen.getByRole('status')).toHaveTextContent(
            /Esto ya lo resolvió otra persona|moderationDecision.conflict/
        );
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                path: `/api/v1/admin/destinations/reviews/${id}/moderate`,
                body: { decision: 'REJECTED', expectedState: 'APPROVED', reason: 'Motivo válido' }
            })
        );
    });

    it.each([
        [
            'locales',
            'venueId',
            PermissionEnum.VENUE_MODERATE_REVIEW,
            'APPROVED',
            'approve',
            'reject'
        ],
        [
            'experiencias',
            'experienceId',
            PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
            'REJECTED',
            'reject',
            'approve'
        ]
    ])('shows the API author and only an available decision in %s', async (tipo, foreignKey, permission, moderationState, hidden, offered) => {
        mocks.permissions = [permission];
        mocks.search = { tipo, estado: 'todas', page: 1 };
        mocks.request.mockResolvedValue(
            list([
                {
                    ...first,
                    [foreignKey]: id,
                    user: null,
                    userId: id,
                    reviewerName: 'Autora de prueba',
                    moderationState
                }
            ])
        );
        mount();
        const card = within(await screen.findByRole('listitem', { name: first.title }));
        expect(
            card.queryByRole('button', { name: `admin-pages.moderationDecision.${hidden}Item` })
        ).not.toBeInTheDocument();
        expect(
            card.getByRole('button', { name: `admin-pages.moderationDecision.${offered}Item` })
        ).toBeVisible();
        expect(card.getByText('Autora de prueba')).toBeVisible();
        expect(card.queryByText(id)).not.toBeInTheDocument();
    });

    it('replaces an approved decision with a rejection in the destination scope', async () => {
        mocks.search = { tipo: 'destinos', estado: 'todas', destinationId: id, page: 1 };
        const approved = { ...first, moderationState: 'APPROVED' };
        mocks.request
            .mockResolvedValueOnce(list([approved]))
            .mockResolvedValueOnce({})
            .mockResolvedValue(list([{ ...approved, moderationState: 'REJECTED' }]));
        mount();
        fireEvent.click(
            within(await screen.findByRole('listitem')).getByRole('button', {
                name: 'admin-pages.moderationDecision.rejectItem'
            })
        );
        const input = within(await screen.findByRole('dialog')).getByRole('textbox');
        fireEvent.change(input, { target: { value: 'Motivo válido' } });
        fireEvent.submit(input.closest('form') as HTMLFormElement);
        expect(await screen.findByText('admin-pages.reviewQueue.REJECTED')).toBeInTheDocument();
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                path: `/api/v1/admin/destinations/reviews/${id}/moderate`,
                body: { decision: 'REJECTED', expectedState: 'APPROVED', reason: 'Motivo válido' }
            })
        );
        expect(mocks.request).toHaveBeenLastCalledWith(
            expect.objectContaining({
                path: `/api/v1/admin/destinations/reviews?page=1&pageSize=20&sort=createdAt%3Aasc&destinationId=${id}`
            })
        );
    });
});
