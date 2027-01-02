/**
 * AC-F2-1.3 (HOS-4140): rejecting a review, or the owner's reply to it, on a venue or an
 * experience asks for the reason.
 */

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingReviewRepliesSection } from '@/features/listing/components/ListingReviewRepliesSection';
import {
    ListingReviewsSection,
    useListingReviewFilters
} from '@/features/listing/components/ListingReviewsSection';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { fetchApi, moderateReview } = vi.hoisted(() => ({
    fetchApi: vi.fn(),
    moderateReview: vi.fn()
}));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
// The texts are part of the criterion: read them from the catalog.
vi.unmock('@/hooks/use-translations');

const REQUIRED = 'Escribí por qué la rechazás';
const review = {
    id: 'review-1',
    title: 'Muy buen lugar',
    content: 'Todo excelente.',
    reviewerName: 'Ana',
    overallRating: 4,
    moderationState: 'PENDING' as const,
    moderationReason: null
};
const reply = {
    id: 'reply-1',
    listingId: 'listing-1',
    createdAt: '2026-03-15T12:00:00Z',
    reviewId: review.id,
    content: 'Gracias por su visita.',
    moderationState: 'PENDING',
    moderationReason: null,
    reviewTitle: review.title,
    reviewAverageRating: 4,
    reviewerName: 'Ana'
};

/** A mutation calls the API on a later tick: without this wait, "not called" proves nothing. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

function Reviews() {
    const filters = useListingReviewFilters();
    return (
        <ListingReviewsSection
            filters={filters}
            moderate={{ mutate: moderateReview, isPending: false, isError: false }}
            reviews={{
                // Only the fields the card reads.
                data: { items: [review as never], pagination: { total: 1 } },
                isLoading: false,
                isError: false
            }}
        />
    );
}

const screens = [
    {
        name: 'reviews',
        isReply: false,
        element: <Reviews />,
        text: review.content,
        reject: 'Rechazar reseña',
        sent: () => moderateReview.mock.calls.map(([input]) => input),
        expected: { reviewId: review.id, decision: 'REJECTED', reason: 'Es publicidad' }
    },
    ...(['venue', 'experience'] as const).map((vertical) => ({
        name: `${vertical} replies`,
        isReply: true,
        element: (
            <ListingReviewRepliesSection
                listingId="listing-1"
                vertical={vertical}
            />
        ),
        text: reply.content,
        reject: 'Rechazar',
        sent: () =>
            fetchApi.mock.calls
                .map(([request]) => request)
                .filter((request) => request.method === 'POST'),
        expected: {
            path: `/api/v1/admin/${vertical}s/reviews/replies/reply-1/moderate`,
            method: 'POST',
            body: { decision: 'REJECTED', reason: 'Es publicidad' },
            schema: expect.anything()
        }
    }))
];

describe.each(screens)('reason to reject in $name (AC-F2-1.3)', (target) => {
    beforeEach(() => {
        moderateReview.mockReset();
        fetchApi.mockReset().mockResolvedValue({
            data: {
                data: {
                    items: [reply],
                    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                }
            }
        });
    });

    async function openRow() {
        renderWithProviders(target.element);
        const row = (await screen.findByText(target.text)).closest('li') as HTMLElement;
        return {
            field: within(row).getByRole('textbox'),
            reject: within(row).getByRole('button', { name: target.reject })
        };
    }

    if (target.isReply) {
        it('does not repeat the listing detail link in its own reply section', async () => {
            await openRow();
            expect(screen.queryByRole('link')).not.toBeInTheDocument();
        });
    }

    it.each([
        ['empty', ''],
        ['only spaces', '   ']
    ])('should not send the decision when the reason is %s', async (_case, value) => {
        const { field, reject } = await openRow();
        fireEvent.change(field, { target: { value } });

        fireEvent.click(reject);

        expect(screen.getByRole('alert')).toHaveTextContent(REQUIRED);
        expect(field).toHaveAccessibleDescription(REQUIRED);
        expect(field).toHaveFocus();
        await settle();
        expect(target.sent()).toEqual([]);
    });

    it('should send the trimmed reason', async () => {
        const { field, reject } = await openRow();
        fireEvent.change(field, { target: { value: ' Es publicidad ' } });

        fireEvent.click(reject);

        await waitFor(() => expect(target.sent()).toEqual([target.expected]));
    });
});
