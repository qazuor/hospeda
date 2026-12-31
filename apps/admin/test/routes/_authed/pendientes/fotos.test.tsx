import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/pendientes/fotos';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({ request: vi.fn(), navigate: vi.fn() }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi: mocks.request
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    createFileRoute: () => (options: object) => ({
        options,
        useSearch: () => ({ page: 1 }),
        useNavigate: () => mocks.navigate
    })
}));

const photos = ['ACCOMMODATION', 'VENUE', 'EXPERIENCE'].map((vertical, index) => ({
    vertical,
    id: `photo-${index}`,
    listing: { name: `Ficha ${index + 1}` },
    owner: { displayName: `Dueño ${index + 1}` },
    uploadedBy:
        index === 0
            ? null
            : {
                  id: index === 1 ? 'test_user_id' : 'other-user',
                  displayName: `Operador ${index + 1}`
              },
    url: 'https://res.cloudinary.com/demo/image/upload/photo.jpg',
    createdAt: `2026-01-0${index + 1}T12:00:00Z`
}));

function mount() {
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing photo queue');
    return renderWithProviders(<Page />);
}

describe('pending photos', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.request.mockResolvedValue({
            data: { items: photos, pagination: { total: 52, pageSize: 20 } }
        });
    });

    it('shows the total and all three verticals in API order with uploader context', async () => {
        mount();
        expect(await screen.findByText('52 fotos por revisar')).toBeInTheDocument();
        expect(
            screen.getAllByRole('listitem').map((card) => card.getAttribute('aria-label'))
        ).toEqual(['Ficha 1', 'Ficha 2', 'Ficha 3']);
        expect(screen.getByText('Dueño: Dueño 1')).toBeInTheDocument();
        expect(screen.getByText('La cargó: sin dato')).toBeInTheDocument();
        expect(screen.getByText('La cargó: Operador 2')).toBeInTheDocument();
        expect(screen.getByRole('img', { name: 'Ficha 1' })).toHaveAttribute(
            'src',
            'https://res.cloudinary.com/demo/image/upload/w_800,q_auto,f_auto,dpr_auto/photo.jpg'
        );
        expect(screen.getByText('La cargó: sin dato').nextElementSibling).toHaveAttribute(
            'datetime',
            photos[0]?.createdAt
        );
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({ path: '/api/v1/admin/listing-photos/review?page=1' })
        );
    });

    it('approves a pending photo and refreshes the queue', async () => {
        mount();
        const card = within(await screen.findByRole('listitem', { name: 'Ficha 1' }));
        mocks.request.mockResolvedValue({
            data: { items: photos.slice(1), pagination: { total: 2, pageSize: 20 } }
        });
        fireEvent.click(card.getByRole('button', { name: /aprobar/i }));
        expect(await screen.findByText('Foto aprobada')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByText('Ficha 1')).not.toBeInTheDocument());
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'PATCH',
                path: '/api/v1/admin/listing-photos/ACCOMMODATION/photo-0/moderation',
                body: { decision: 'APPROVED' }
            })
        );
    });

    it('rejects a pending photo with the reason entered in the dialog', async () => {
        mount();
        const card = within(await screen.findByRole('listitem', { name: 'Ficha 2' }));
        fireEvent.click(card.getByRole('button', { name: /rechazar/i }));
        const dialog = within(await screen.findByRole('dialog'));
        fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'No corresponde' } });
        fireEvent.click(dialog.getByRole('button', { name: 'Rechazar' }));
        expect(await screen.findByText('Foto rechazada')).toBeInTheDocument();
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'PATCH',
                path: '/api/v1/admin/listing-photos/VENUE/photo-1/moderation',
                body: { decision: 'REJECTED', rejectionReason: 'No corresponde' }
            })
        );
    });

    it('warns the uploader and submits only after they confirm', async () => {
        mount();
        const card = within(await screen.findByRole('listitem', { name: 'Ficha 2' }));
        fireEvent.click(card.getByRole('button', { name: /aprobar/i }));
        const dialog = within(await screen.findByRole('alertdialog'));
        expect(dialog.getByText('La cargaste vos')).toBeInTheDocument();
        expect(mocks.request).not.toHaveBeenCalledWith(
            expect.objectContaining({ method: 'PATCH' })
        );
        fireEvent.click(dialog.getByRole('button', { name: 'Aprobar' }));
        expect(await screen.findByText('Foto aprobada')).toBeInTheDocument();
        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'PATCH',
                path: '/api/v1/admin/listing-photos/VENUE/photo-1/moderation'
            })
        );
    });
});
