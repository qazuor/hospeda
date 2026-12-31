import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/pendientes/videos';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({ request: vi.fn(), navigate: vi.fn(), search: {} }));
vi.mock('@/lib/api/client', () => ({ fetchApi: mocks.request }));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    createFileRoute: () => (options: object) => ({
        options,
        useSearch: () => mocks.search,
        useNavigate: () => mocks.navigate
    })
}));

const item = (name: string) => ({
    id: name,
    listing: { id: 'ficha', name },
    owner: { displayName: 'Lucía' },
    previewUrl: 'https://example.test/private',
    createdAt: '2026-01-01T00:00:00Z'
});
const list = (names: string[], total = names.length) => ({
    data: { items: names.map(item), pagination: { pageSize: 20, total } }
});

function mount() {
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing video queue page');
    return renderWithProviders(<Page />);
}

describe('pending videos', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.search = {};
    });

    it('opens all three pending video lists together from the inbox search', async () => {
        const validate = Route.options.validateSearch;
        if (typeof validate !== 'function') throw new Error('Missing route search validator');
        mocks.search = validate({ vertical: 'all' });
        mocks.request.mockImplementation(async ({ path }: { path: string }) => {
            const segment = path.split('/')[4] ?? '';
            return list([`Video ${segment}`]);
        });
        mount();
        expect(screen.getByRole('combobox')).toHaveValue('all');
        for (const segment of ['accommodations', 'venues', 'experiences']) {
            expect(await screen.findByRole('listitem', { name: `Video ${segment}` })).toBeVisible();
            expect(mocks.request).toHaveBeenCalledWith(
                expect.objectContaining({ path: `/api/v1/admin/${segment}/videos/review?page=1` })
            );
        }
        expect(screen.getAllByRole('listitem')).toHaveLength(3);
    });

    it.each([
        ['accommodation', 'accommodations'],
        ['venue', 'venues'],
        ['experience', 'experiences']
    ])('reads %s from the URL and shows ordered private previews with the real total', async (vertical, collection) => {
        mocks.search = { vertical, page: 2 };
        mocks.request.mockResolvedValue(list(['Primero', 'Segundo'], 50));
        const { container } = mount();
        await screen.findByText('Primero');
        expect(
            screen.getAllByRole('listitem').map((card) => card.getAttribute('aria-label'))
        ).toEqual(['Primero', 'Segundo']);
        expect(screen.getAllByText('Lucía')).toHaveLength(2);
        expect(container.querySelector('time')).toHaveAttribute('datetime', '2026-01-01T00:00:00Z');
        expect(container.querySelector('video')).toHaveAttribute('preload', 'none');
        expect(container.querySelector('video')).toHaveAttribute(
            'src',
            'https://example.test/private'
        );
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({ path: `/api/v1/admin/${collection}/videos/review?page=2` })
        );
        expect(screen.getByText(/videos por revisar|videoQueue.count/)).toBeInTheDocument();
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'venue' } });
        expect(mocks.navigate).toHaveBeenCalledWith({ search: { vertical: 'venue', page: 1 } });
    });

    it('approves against PENDING and advances focus when the card leaves', async () => {
        mocks.request
            .mockResolvedValueOnce(list(['Primero', 'Segundo']))
            .mockResolvedValueOnce({})
            .mockResolvedValue(list(['Segundo']));
        mount();
        const first = await screen.findByRole('listitem', { name: 'Primero' });
        const approve = within(first).getAllByRole('button')[0];
        approve?.focus();
        if (approve) fireEvent.click(approve);
        await waitFor(() => expect(screen.queryByText('Primero')).not.toBeInTheDocument());
        expect(screen.getByRole('listitem', { name: 'Segundo' })).toHaveFocus();
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                path: '/api/v1/admin/accommodations/ficha/videos/Primero/moderation',
                method: 'PATCH',
                body: { decision: 'APPROVED', expectedState: 'PENDING', rejectionReason: undefined }
            })
        );
    });

    it('submits the rejection reason under the video API field name', async () => {
        mocks.request
            .mockResolvedValueOnce(list(['Primero']))
            .mockResolvedValueOnce({})
            .mockResolvedValue(list([]));
        mount();
        const first = await screen.findByRole('listitem', { name: 'Primero' });
        const reject = within(first).getAllByRole('button')[1];
        if (reject) fireEvent.click(reject);
        const dialog = within(await screen.findByRole('dialog'));
        fireEvent.change(dialog.getByRole('textbox'), {
            target: { value: 'Contenido inapropiado' }
        });
        const submit = dialog.getByRole('textbox').closest('form');
        if (submit) fireEvent.submit(submit);
        await waitFor(() =>
            expect(mocks.request).toHaveBeenCalledWith(
                expect.objectContaining({
                    body: {
                        decision: 'REJECTED',
                        expectedState: 'PENDING',
                        rejectionReason: 'Contenido inapropiado'
                    }
                })
            )
        );
    });
});
