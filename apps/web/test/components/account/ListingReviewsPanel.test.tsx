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
    listReceivedByOwner: vi.fn(),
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
        // P-231: no visible card title under the page title; the h2 is for heading order only.
        expect(screen.getByRole('heading', { level: 2 })).toHaveClass('sr-only');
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
        // `p`: while saving, the same text is still in the textarea about to unmount.
        expect(
            await screen.findByText('Gracias por tu visita', { selector: 'p' })
        ).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Editar respuesta' })).toBeInTheDocument();
    });
});

describe('ListingReviewsPanel review status', () => {
    it('labels each listed review as published, apart from its reply status', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW]));

        renderPanel();

        expect(await screen.findByText('Publicada')).toBeInTheDocument();
    });

    it.each([
        ['en', 'Published'],
        ['pt', 'Publicada']
    ] as const)('says it in %s', async (locale, word) => {
        api.listReceived.mockResolvedValue(page([REVIEW]));

        render(
            <ListingReviewsPanel
                locale={locale}
                vertical="venue"
                listingId={LISTING_ID}
            />
        );

        expect(await screen.findByText(word)).toBeInTheDocument();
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
        // `p`: while saving, the same text is still in the textarea about to unmount.
        expect(await screen.findByText('Texto nuevo', { selector: 'p' })).toBeInTheDocument();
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

describe.each([
    'venue',
    'experience'
] as const)('ListingReviewsPanel across all listings (%s, HOS-3050)', (vertical) => {
    const OTHER_LISTING_ID = '44444444-4444-4444-8444-444444444444';
    const OWNER_REVIEW = {
        ...REVIEW,
        listingId: OTHER_LISTING_ID,
        listingName: 'Parrilla Don José',
        listingSlug: 'parrilla-don-jose'
    };
    const renderAll = () =>
        render(
            <ListingReviewsPanel
                locale="es"
                vertical={vertical}
            />
        );

    it('reads the owner-wide endpoint, never the per-listing one', async () => {
        api.listReceivedByOwner.mockResolvedValue(page([OWNER_REVIEW]));

        renderAll();

        expect(await screen.findByText('Se come muy bien.')).toBeInTheDocument();
        expect(api.listReceivedByOwner).toHaveBeenCalledWith(
            expect.objectContaining({ vertical, unanswered: false, page: 1 })
        );
        expect(api.listReceived).not.toHaveBeenCalled();
    });

    it('names the listing each review is on and links to its public page', async () => {
        api.listReceivedByOwner.mockResolvedValue(page([OWNER_REVIEW]));

        renderAll();

        const link = await screen.findByRole('link', { name: 'Parrilla Don José' });
        expect(link.getAttribute('href')).toContain('parrilla-don-jose');
    });

    it('answers a review through the listing that review belongs to', async () => {
        api.listReceivedByOwner.mockResolvedValue(page([OWNER_REVIEW]));
        api.create.mockResolvedValue({ ok: true, data: REPLY });
        renderAll();
        await screen.findByText('Se come muy bien.');

        fireEvent.click(screen.getByRole('button', { name: 'Responder' }));
        fireEvent.change(screen.getByLabelText('Tu respuesta'), {
            target: { value: 'Gracias por tu visita' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Publicar respuesta' }));

        await waitFor(() =>
            expect(api.create).toHaveBeenCalledWith({
                vertical,
                listingId: OTHER_LISTING_ID,
                reviewId: REVIEW.id,
                content: 'Gracias por tu visita'
            })
        );
    });

    it('keeps the unanswered filter on the owner-wide endpoint', async () => {
        api.listReceivedByOwner.mockResolvedValue(page([OWNER_REVIEW]));
        renderAll();
        await screen.findByText('Se come muy bien.');

        fireEvent.click(screen.getByRole('button', { name: 'Sin responder' }));

        await waitFor(() =>
            expect(api.listReceivedByOwner).toHaveBeenLastCalledWith(
                expect.objectContaining({ unanswered: true, page: 1 })
            )
        );
    });

    it('does not show the listing line on a single listing page', async () => {
        api.listReceived.mockResolvedValue(page([REVIEW]));

        renderPanel(vertical);

        await screen.findByText('Se come muy bien.');
        expect(screen.queryByRole('link', { name: 'Parrilla Don José' })).toBeNull();
    });
});

describe('ListingReviewsPanel initialFilter (HOS-3117)', () => {
    it('opens on «Sin responder» when the pending item links there', async () => {
        api.listReceivedByOwner.mockResolvedValue(page([REVIEW]));

        render(
            <ListingReviewsPanel
                locale="es"
                vertical="venue"
                initialFilter="unanswered"
            />
        );
        await screen.findByText('Se come muy bien.');

        expect(api.listReceivedByOwner).toHaveBeenCalledWith(
            expect.objectContaining({ vertical: 'venue', unanswered: true })
        );
        expect(api.listReceivedByOwner).not.toHaveBeenCalledWith(
            expect.objectContaining({ unanswered: false })
        );
    });

    it('asks for every review by default', async () => {
        api.listReceivedByOwner.mockResolvedValue(page([REVIEW]));

        render(
            <ListingReviewsPanel
                locale="es"
                vertical="experience"
            />
        );
        await screen.findByText('Se come muy bien.');

        expect(api.listReceivedByOwner).toHaveBeenCalledWith(
            expect.objectContaining({ unanswered: false })
        );
    });
});
