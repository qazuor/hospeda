/**
 * AC-F2-1.3 (HOS-4142): rejecting an owner's reply on an accommodation asks for the reason.
 *
 * Runs over the real hook with only the HTTP client faked, so "does not call the API" is
 * asserted on the client and not on a mocked mutation.
 */

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccommodationReviewRepliesSection } from '@/features/accommodations/components/AccommodationReviewRepliesSection';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
// The texts are part of the criterion: read them from the catalog.
vi.unmock('@/hooks/use-translations');

const REQUIRED = 'Escribí por qué la rechazás';
const reply = {
    id: 'reply-1',
    accommodationId: 'acc-1',
    createdAt: '2026-03-15T12:00:00Z',
    reviewId: 'review-1',
    content: 'Gracias por su visita.',
    moderationState: 'PENDING',
    moderationReason: null,
    reviewTitle: 'Muy buen lugar',
    reviewAverageRating: 4.5,
    reviewerName: 'Ana'
};

/** A mutation calls the API on a later tick: without this wait, "not called" proves nothing. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** The decisions that reached the API. */
const sentDecisions = () =>
    fetchApi.mock.calls.map(([request]) => request).filter((request) => request.method === 'POST');

describe('reason to reject an owner reply (AC-F2-1.3)', () => {
    beforeEach(() => {
        fetchApi.mockReset().mockImplementation(async ({ method }: { method?: string }) => ({
            data: {
                data:
                    method === 'POST'
                        ? reply
                        : {
                              items: [reply],
                              pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                          }
            }
        }));
    });

    async function openRow() {
        renderWithProviders(<AccommodationReviewRepliesSection accommodationId="acc-1" />);
        await screen.findByText(reply.content);
        return screen.getByRole('textbox');
    }

    it.each([
        ['empty', ''],
        ['only spaces', '   ']
    ])('should not call the API when the reason is %s', async (_case, value) => {
        const field = await openRow();
        fireEvent.change(field, { target: { value } });

        fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));

        expect(screen.getByRole('alert')).toHaveTextContent(REQUIRED);
        expect(field).toHaveAccessibleDescription(REQUIRED);
        expect(field).toBeInvalid();
        expect(field).toHaveFocus();
        await settle();
        expect(sentDecisions()).toEqual([]);
    });

    it('should clear the error while typing and send the trimmed reason', async () => {
        const field = await openRow();
        fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));

        fireEvent.change(field, { target: { value: '  Insulta al huésped ' } });
        expect(screen.queryByText(REQUIRED)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));

        await waitFor(() =>
            expect(sentDecisions()).toEqual([
                {
                    path: '/api/v1/admin/accommodations/reviews/replies/reply-1/moderate',
                    method: 'POST',
                    body: { decision: 'REJECTED', reason: 'Insulta al huésped' },
                    schema: expect.anything()
                }
            ])
        );
    });

    it('does not repeat the accommodation detail link in its own reply section', async () => {
        await openRow();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('should still approve without a reason', async () => {
        await openRow();

        fireEvent.click(screen.getByRole('button', { name: 'Aprobar' }));

        await waitFor(() =>
            expect(sentDecisions()).toEqual([
                expect.objectContaining({ body: { decision: 'APPROVED' } })
            ])
        );
    });
});
