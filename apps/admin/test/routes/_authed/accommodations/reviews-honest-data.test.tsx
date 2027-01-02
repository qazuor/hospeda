/**
 * The reviews tab of an accommodation shows only real data (HOS-4158): AC-F2-4.1, AC-F2-4.2.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route } from '../../../../src/routes/_authed/catalogo/alojamientos/$id_.reviews';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const { fetchApi, accommodation } = vi.hoisted(() => ({
    fetchApi: vi.fn(),
    accommodation: vi.fn()
}));

vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/features/accommodations/hooks/useAccommodationQuery', () => ({
    useAccommodationQuery: () => ({ data: accommodation(), isLoading: false })
}));
vi.mock('@/features/accommodations/components/AccommodationSubTabLayout', () => ({
    AccommodationSubTabLayout: ({ children }: { readonly children: ReactNode }) => children
}));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: object) => ({ options, useParams: () => ({ id: 'acc-1' }) })
}));

const reply = {
    id: 'reply-1',
    reviewId: 'review-1',
    content: 'Gracias por su visita.',
    moderationState: 'PENDING',
    moderationReason: null,
    reviewTitle: 'Muy buen lugar',
    reviewAverageRating: 4.5,
    reviewerName: 'Ana'
};

function renderTab(data: { readonly reviewsCount: number; readonly averageRating: number }) {
    accommodation.mockReturnValue({ id: 'acc-1', name: 'Hotel Sol', ...data });
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing route component');
    return renderWithProviders(<Page />);
}

describe('reviews tab of an accommodation', () => {
    beforeEach(() => {
        fetchApi.mockReset().mockResolvedValue({
            data: {
                data: {
                    items: [reply],
                    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                }
            }
        });
    });

    it('should show the real average and total, and no invented distribution (AC-F2-4.1)', async () => {
        const { container } = renderTab({ reviewsCount: 12, averageRating: 4.2 });
        await screen.findByText(reply.content);

        expect(screen.getByText('4,2')).toBeVisible();
        expect(screen.getByText('12')).toBeVisible();
        expect(container).not.toHaveTextContent('%');
        expect(container).not.toHaveTextContent(/distribuci/i);
        expect(container).not.toHaveTextContent(/actualización futura|estadísticas agregadas/i);
        // One row of stars: the average. The distribution drew one more per score.
        expect(screen.getAllByText('★', { exact: true })).toHaveLength(5);
    });

    it('should show and moderate a pending reply with no approved reviews (AC-F2-4.2)', async () => {
        renderTab({ reviewsCount: 0, averageRating: 0 });

        expect(await screen.findByText(reply.content)).toBeVisible();
        expect(
            screen.getByText('Aún no hay reseñas aprobadas para este alojamiento.')
        ).toBeVisible();

        fireEvent.click(screen.getByRole('button', { name: 'Aprobar' }));

        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: '/api/v1/admin/accommodations/reviews/replies/reply-1/moderate',
                method: 'POST',
                body: { decision: 'APPROVED' },
                schema: expect.anything()
            })
        );
    });
});
