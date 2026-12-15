/**
 * @file ListingReviewsPanel.test.tsx
 * @description The owner's received reviews of ONE venue or experience, and the
 * reply controls (HOS-2707). Same behaviour as the accommodation panel, scoped to
 * a listing and driven by `listingReviewRepliesApi`.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
    listReceived: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn()
}));

vi.mock('../../../src/lib/api/endpoints-protected-review-replies', () => ({
    listingReviewRepliesApi: api
}));

import { ListingReviewsPanel } from '../../../src/components/account/ListingReviewsPanel.client';

const LISTING_ID = '11111111-1111-4111-8111-111111111111';

const REVIEW = {
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Excelente lugar',
    content: 'Se come muy bien.',
    averageRating: 4.5,
    createdAt: '2026-11-01T10:00:00Z',
    reviewerName: 'Ana P.',
    reply: null
};

const REPLY = {
    id: '33333333-3333-4333-8333-333333333333',
    reviewId: REVIEW.id,
    content: 'Gracias por tu visita',
    moderationState: 'APPROVED',
    createdAt: '2026-11-02T10:00:00Z',
    editedAt: null
};

function page(items: unknown[], canRespond = true) {
    return { ok: true, data: { items, total: items.length, canRespond } };
}

const renderPanel = (vertical: 'venue' | 'experience' = 'venue') =>
    render(
        <ListingReviewsPanel
            locale="es"
            vertical={vertical}
            listingId={LISTING_ID}
        />
    );

beforeEach(() => {
    vi.clearAllMocks();
});

describe.each(['venue', 'experience'] as const)('ListingReviewsPanel (%s)', (vertical) => {
    it('lists the reviews of THIS listing through the vertical-scoped endpoint', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW]));

        renderPanel(vertical);

        expect(await screen.findByText('Se come muy bien.')).toBeInTheDocument();
        expect(screen.getByText('Ana P.')).toBeInTheDocument();
        expect(api.listReceived).toHaveBeenCalledWith(
            expect.objectContaining({ vertical, listingId: LISTING_ID, unanswered: false })
        );
    });

    it('publishes a reply for the listing and shows it in place of the form', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW]));
        api.create.mockResolvedValue({ ok: true, data: REPLY });
        renderPanel(vertical);
        await screen.findByText('Se come muy bien.');

        fireEvent.click(screen.getByRole('button', { name: 'Responder' }));
        fireEvent.change(screen.getByLabelText('Tu respuesta'), {
            target: { value: '  Gracias por tu visita  ' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Publicar respuesta' }));

        await waitFor(() =>
            expect(api.create).toHaveBeenCalledWith({
                vertical,
                listingId: LISTING_ID,
                reviewId: REVIEW.id,
                content: 'Gracias por tu visita'
            })
        );
        expect(await screen.findByText('Gracias por tu visita')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Editar respuesta' })).toBeInTheDocument();
    });
});

describe('ListingReviewsPanel', () => {
    it('asks only for unanswered reviews when the filter is chosen', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW]));
        renderPanel();
        await screen.findByText('Se come muy bien.');

        fireEvent.click(screen.getByRole('button', { name: 'Sin responder' }));

        await waitFor(() =>
            expect(api.listReceived).toHaveBeenLastCalledWith(
                expect.objectContaining({ unanswered: true, page: 1 })
            )
        );
    });

    it('under the unanswered filter, removes the answered review and tells the owner', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW]));
        api.create.mockResolvedValue({ ok: true, data: REPLY });
        renderPanel();
        await screen.findByText('Se come muy bien.');
        fireEvent.click(screen.getByRole('button', { name: 'Sin responder' }));
        await waitFor(() =>
            expect(api.listReceived).toHaveBeenLastCalledWith(
                expect.objectContaining({ unanswered: true })
            )
        );
        await screen.findByText('Se come muy bien.');

        fireEvent.click(screen.getByRole('button', { name: 'Responder' }));
        fireEvent.change(screen.getByLabelText('Tu respuesta'), {
            target: { value: 'Gracias por tu visita' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Publicar respuesta' }));

        expect(await screen.findByText('Respuesta publicada')).toBeInTheDocument();
        expect(screen.queryByText('Se come muy bien.')).not.toBeInTheDocument();
    });

    it('does not send an empty reply', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW]));
        renderPanel();
        await screen.findByText('Se come muy bien.');

        fireEvent.click(screen.getByRole('button', { name: 'Responder' }));
        fireEvent.click(screen.getByRole('button', { name: 'Publicar respuesta' }));

        expect(await screen.findByText('Escribí una respuesta.')).toBeInTheDocument();
        expect(api.create).not.toHaveBeenCalled();
    });

    it('edits an existing reply through the update endpoint', async () => {
        api.listReceived.mockResolvedValue(page([{ ...REVIEW, reply: REPLY }]));
        api.update.mockResolvedValue({
            ok: true,
            data: { ...REPLY, content: 'Texto nuevo', editedAt: '2026-11-03T10:00:00Z' }
        });
        renderPanel('experience');
        await screen.findByText('Gracias por tu visita');

        fireEvent.click(screen.getByRole('button', { name: 'Editar respuesta' }));
        fireEvent.change(screen.getByLabelText('Tu respuesta'), {
            target: { value: 'Texto nuevo' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() =>
            expect(api.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    vertical: 'experience',
                    listingId: LISTING_ID,
                    content: 'Texto nuevo'
                })
            )
        );
        expect(await screen.findByText('Texto nuevo')).toBeInTheDocument();
        expect(screen.getByText(/editada/)).toBeInTheDocument();
        expect(api.create).not.toHaveBeenCalled();
    });

    it('tells the owner a held reply is not public yet', async () => {
        api.listReceived.mockResolvedValue(
            page([{ ...REVIEW, reply: { ...REPLY, moderationState: 'PENDING' } }])
        );
        renderPanel();
        expect(
            await screen.findByText(/está en revisión y todavía no se muestra/)
        ).toBeInTheDocument();
    });

    it('offers no edit on a reply an admin hid, only deletion', async () => {
        api.listReceived.mockResolvedValue(
            page([{ ...REVIEW, reply: { ...REPLY, moderationState: 'REJECTED' } }])
        );
        renderPanel();
        expect(await screen.findByText(/ocultó esta respuesta/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Editar respuesta' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Eliminar respuesta' })).toBeInTheDocument();
    });

    it('replaces the reply controls with an upsell, pointing to the vertical plans, when the plan lacks the entitlement', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW], false));
        renderPanel('venue');
        expect(await screen.findByText('Responder reseñas no está en tu plan')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Responder' })).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver planes' })).toHaveAttribute(
            'href',
            expect.stringContaining('planes/comer-y-salir/precios')
        );
    });

    it('maps a missing entitlement answered by the write route to its message', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW]));
        api.create.mockResolvedValue({
            ok: false,
            error: { status: 403, code: 'ENTITLEMENT_REQUIRED' }
        });
        renderPanel();
        await screen.findByText('Se come muy bien.');

        fireEvent.click(screen.getByRole('button', { name: 'Responder' }));
        fireEvent.change(screen.getByLabelText('Tu respuesta'), { target: { value: 'Hola' } });
        fireEvent.click(screen.getByRole('button', { name: 'Publicar respuesta' }));

        expect(
            await screen.findByText('Tu plan actual no incluye responder reseñas.')
        ).toBeInTheDocument();
    });

    it('shows the empty state when the listing has no reviews yet', async () => {
        api.listReceived.mockResolvedValue(page([]));
        renderPanel();
        expect(await screen.findByText('Todavía no recibiste reseñas')).toBeInTheDocument();
    });
});
