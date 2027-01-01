/**
 * HOS-4586: a moderator reads who a text is about, who wrote it and, for a reply, the review it
 * answers. No raw id is left on screen.
 */

import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplyQueueSection } from '@/routes/_authed/clientes/oficios/moderacion/-components/ReplyQueueSection';
import { ReviewQueueSection } from '@/routes/_authed/clientes/oficios/moderacion/-components/ReviewQueueSection';
import { entityRefFixture } from '../../helpers/entity-ref-fixture';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { readonly children: React.ReactNode }) => <a href="/">{children}</a>
}));

const REVIEW_ID = '2b1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b';
const provider = entityRefFixture({
    type: 'hostTrade',
    id: '3c1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
    name: 'Plomería López',
    context: [{ kind: 'text', value: 'Plomería' }]
});
const host = entityRefFixture({ name: 'Ana Anfitriona' });
const review = {
    overallRating: 2,
    content: 'Llegó tarde.',
    createdAt: '2026-12-01T15:00:00.000Z',
    deletedAt: null as string | null
};
const reply = {
    id: 'reply-1',
    reviewId: REVIEW_ID,
    content: 'Hubo un corte de ruta.',
    moderationState: 'PENDING',
    reviewEditedAfterReply: false,
    provider,
    author: entityRefFixture({ name: 'Pablo Plomero' }),
    review: { ...review, author: host }
};
const answer = (item: unknown) =>
    fetchApi.mockResolvedValue({
        data: {
            data: {
                items: [item],
                pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
            }
        }
    });

beforeEach(() => fetchApi.mockReset());

describe('names in the moderation queues (HOS-4586)', () => {
    it('a reply names its provider, its author and the review it answers', async () => {
        answer(reply);
        renderWithProviders(<ReplyQueueSection />);

        const row = within(await screen.findByRole('listitem'));
        for (const text of [
            'Plomería López',
            'Pablo Plomero',
            'Valoración que responde',
            'Ana Anfitriona',
            'Llegó tarde.',
            'Puntaje: 2 de 5',
            '01/12/2026'
        ]) {
            expect(row.getByText(text)).toBeInTheDocument();
        }
        expect(row.queryByText('Esta valoración está borrada.')).not.toBeInTheDocument();
        for (const id of [REVIEW_ID, provider.id, host.id])
            expect(document.body).not.toHaveTextContent(id);
    });

    it('says when the answered review has no comment or is deleted', async () => {
        answer({
            ...reply,
            review: { ...reply.review, content: null, deletedAt: '2026-12-02T15:00:00.000Z' }
        });
        renderWithProviders(<ReplyQueueSection />);

        expect(await screen.findByText('Sin comentario escrito.')).toBeInTheDocument();
        expect(screen.getByText('Esta valoración está borrada.')).toBeInTheDocument();
    });

    it('a review names its provider and its author, with its stars and day', async () => {
        answer({
            ...review,
            id: REVIEW_ID,
            respectedBenefit: true,
            moderationState: 'APPROVED',
            provider,
            author: host
        });
        renderWithProviders(<ReviewQueueSection />);

        const row = within(await screen.findByRole('listitem'));
        for (const text of ['Plomería López', 'Ana Anfitriona', 'Puntaje: 2 de 5', '01/12/2026'])
            expect(row.getByText(text)).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent(REVIEW_ID);
    });
});
