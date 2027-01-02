import { type EntityRef, PermissionEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatShortDate } from '@/lib/format-helpers';
import { Route } from '@/routes/_authed/pendientes/resenas';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({
    request: vi.fn(),
    navigate: vi.fn(),
    search: {},
    permissions: [] as PermissionEnum[]
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) => key,
        tPlural: (key: string, count: number) => `${key}:${count}`
    })
}));
vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi: mocks.request
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    Link: ({
        to,
        params,
        children
    }: {
        to: string;
        params: { id: string };
        children: ReactNode;
    }) => <a href={to.replace('$id', params.id)}>{children}</a>,
    createFileRoute: () => (options: object) => ({
        options,
        useSearch: () => mocks.search,
        useNavigate: () => mocks.navigate,
        useRouteContext: () => ({ reviewPermissions: mocks.permissions })
    })
}));

const cases = [
    ['alojamientos', 'accommodations', PermissionEnum.ACCOMMODATION_REVIEW_MODERATE],
    ['locales', 'venues', PermissionEnum.VENUE_MODERATE_REVIEW],
    ['experiencias', 'experiences', PermissionEnum.EXPERIENCE_MODERATE_REVIEW]
] as const;
const first = {
    id: '1',
    accommodationId: 'acc-1',
    listingId: 'listing-1',
    createdAt: '2026-03-15T12:00:00Z',
    content: 'Respuesta nueva',
    moderationState: 'PENDING',
    reviewAverageRating: 4
};
const second = {
    ...first,
    id: '2',
    accommodationId: 'acc-2',
    listingId: 'listing-2',
    createdAt: '2026-03-14T12:00:00Z',
    content: 'Respuesta anterior'
};
const targetTypes = {
    accommodations: 'accommodation',
    venues: 'venue',
    experiences: 'experience'
} as const;
const targetOf = ({
    type,
    reply
}: {
    type: EntityRef['type'];
    reply: typeof first;
}): EntityRef => ({
    type,
    id: type === 'accommodation' ? reply.accommodationId : reply.listingId,
    status: 'ok',
    name: `Ficha ${reply.id}`,
    context: []
});
const list = (items: readonly (typeof first)[]) => ({
    data: {
        data: { items, pagination: { page: 1, pageSize: 20, total: items.length, totalPages: 1 } }
    }
});

function mount() {
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing review queue page');
    renderWithProviders(<Page />);
}

function validateSearch(input: Record<string, unknown>) {
    const validate = Route.options.validateSearch;
    if (typeof validate !== 'function') throw new Error('Missing route search validator');
    return validate(input);
}

describe('pending owner replies', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.permissions = [PermissionEnum.ACCESS_API_ADMIN];
        mocks.search = validateSearch({ vista: 'respuestas', tipo: 'alojamientos' });
        mocks.request.mockResolvedValue(list([first, second]));
    });

    it.each(
        cases
    )('opens %s already filtered and renders the API total and order', async (tipo, segment, permission) => {
        mocks.search = validateSearch({
            vista: 'respuestas',
            tipo,
            estado: 'APPROVED'
        });
        mocks.permissions.push(permission);
        mount();
        expect(
            await screen.findByRole('heading', { name: 'admin-pages.reviewQueue.replyCount:2' })
        ).toBeInTheDocument();
        const items = screen.getAllByRole('listitem');
        expect(items).toHaveLength(2);
        expect(items[0]).toHaveTextContent(first.content);
        expect(items[1]).toHaveTextContent(second.content);
        expect(mocks.request).toHaveBeenCalledExactlyOnceWith({
            path: `/api/v1/admin/${segment}/reviews/replies?page=1&pageSize=20&moderationState=PENDING`
        });
    });

    it.each([
        [
            'alojamientos',
            PermissionEnum.ACCOMMODATION_REVIEW_MODERATE,
            PermissionEnum.ACCOMMODATION_VIEW_ALL,
            'accommodation',
            '/catalogo/alojamientos/acc-'
        ],
        [
            'locales',
            PermissionEnum.VENUE_MODERATE_REVIEW,
            PermissionEnum.VENUE_VIEW_ALL,
            'venue',
            '/catalogo/comer-y-salir/listing-'
        ],
        [
            'experiencias',
            PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
            PermissionEnum.EXPERIENCE_VIEW_ALL,
            'experience',
            '/catalogo/experiencias/listing-'
        ]
    ] as const)('names the listing of each %s reply and links to it', async (tipo, moderate, view, type, hrefPrefix) => {
        mocks.request.mockResolvedValue(
            list([first, second].map((reply) => ({ ...reply, target: targetOf({ type, reply }) })))
        );
        mocks.search = validateSearch({ vista: 'respuestas', tipo });
        mocks.permissions.push(moderate, view);
        mount();

        const rows = await screen.findAllByRole('listitem');
        expect(rows).toHaveLength(2);
        for (const [index, row] of rows.entries()) {
            expect(within(row).getByRole('link', { name: `Ficha ${index + 1}` })).toHaveAttribute(
                'href',
                `${hrefPrefix}${index + 1}`
            );
        }
    });

    it.each(
        cases
    )('displays each %s reply date without linking when target view is denied', async (tipo, segment, moderate) => {
        const type = targetTypes[segment];
        mocks.request.mockResolvedValue(
            list([first, second].map((reply) => ({ ...reply, target: targetOf({ type, reply }) })))
        );
        mocks.search = validateSearch({ vista: 'respuestas', tipo });
        mocks.permissions.push(moderate);
        mount();

        await screen.findByText(first.content);
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(screen.getByText('Ficha 1')).toBeInTheDocument();
        for (const reply of [first, second]) {
            expect(screen.getByText(formatShortDate({ date: reply.createdAt }))).toHaveAttribute(
                'datetime',
                reply.createdAt
            );
        }
    });

    it('does not fetch replies with only the accommodation review read permission', () => {
        mocks.permissions.push(PermissionEnum.ACCOMMODATION_REVIEW_VIEW);
        mount();
        expect(mocks.request).not.toHaveBeenCalled();
        expect(screen.queryByRole('list')).not.toBeInTheDocument();
    });

    it('changes view in the URL and selects an allowed reply type', async () => {
        mocks.permissions.push(
            PermissionEnum.DESTINATION_REVIEW_VIEW,
            PermissionEnum.VENUE_MODERATE_REVIEW
        );
        mocks.search = validateSearch({ tipo: 'destinos', page: 4 });
        mocks.request.mockResolvedValue({
            data: { items: [], pagination: { total: 0, pageSize: 20 } }
        });
        mount();
        fireEvent.change(screen.getByRole('combobox', { name: 'admin-pages.reviewQueue.view' }), {
            target: { value: 'respuestas' }
        });
        expect(mocks.navigate).toHaveBeenCalledWith({
            search: expect.objectContaining({ vista: 'respuestas', tipo: 'locales', page: 1 })
        });
        await screen.findByText('admin-pages.reviewQueue.empty');
    });

    it('approves, rejects with a nonblank reason, and refreshes after both decisions', async () => {
        mocks.permissions.push(PermissionEnum.ACCOMMODATION_REVIEW_MODERATE);
        mocks.request
            .mockResolvedValueOnce(list([first, second]))
            .mockResolvedValueOnce({ data: { data: {} } })
            .mockResolvedValueOnce(list([second]))
            .mockResolvedValueOnce({ data: { data: {} } })
            .mockResolvedValueOnce(list([]));
        mount();
        const [newest] = await screen.findAllByRole('listitem');
        if (!newest) throw new Error('Missing pending reply');
        fireEvent.click(within(newest).getByRole('button', { name: /\.approve$/ }));
        await screen.findByRole('heading', { name: 'admin-pages.reviewQueue.replyCount:1' });
        const remaining = within(screen.getByRole('listitem'));
        const reject = remaining.getByRole('button', { name: /\.reject$/ });
        fireEvent.click(reject);
        expect(mocks.request).toHaveBeenCalledTimes(3);
        fireEvent.change(remaining.getByRole('textbox'), {
            target: { value: '  Contiene insultos  ' }
        });
        fireEvent.click(reject);
        await waitFor(() => expect(screen.queryByRole('listitem')).not.toBeInTheDocument());
        expect(mocks.request).toHaveBeenNthCalledWith(2, {
            path: '/api/v1/admin/accommodations/reviews/replies/1/moderate',
            method: 'POST',
            body: { decision: 'APPROVED' },
            schema: expect.anything()
        });
        expect(mocks.request).toHaveBeenNthCalledWith(4, {
            path: '/api/v1/admin/accommodations/reviews/replies/2/moderate',
            method: 'POST',
            body: { decision: 'REJECTED', reason: 'Contiene insultos' },
            schema: expect.anything()
        });
    });
});
