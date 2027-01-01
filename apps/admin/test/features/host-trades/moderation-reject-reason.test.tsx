/**
 * AC-F2-1.3 (HOS-4148): rejecting a host-trade review asks for the reason.
 */

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewQueueSection } from '@/routes/_authed/clientes/oficios/moderacion/-components/ReviewQueueSection';
import { entityRefFixture } from '../../helpers/entity-ref-fixture';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
// The texts are part of the criterion: read them from the catalog.
vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { readonly children: React.ReactNode }) => <a href="/">{children}</a>
}));

const REQUIRED = 'Escribí por qué la rechazás';
const review = {
    id: 'review-1',
    content: 'No vino a la hora.',
    overallRating: 2,
    respectedBenefit: true,
    moderationState: 'PENDING',
    createdAt: '2026-12-01T15:00:00.000Z',
    provider: entityRefFixture({ type: 'hostTrade', name: 'Plomería López' }),
    author: entityRefFixture()
};

/** A mutation calls the API on a later tick: without this wait, "not called" proves nothing. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** The decisions that reached the API. */
const sentDecisions = () =>
    fetchApi.mock.calls
        .map(([request]) => request)
        .filter((request) => request.method !== undefined && request.method !== 'GET');

describe('reason to reject a host-trade review (AC-F2-1.3)', () => {
    beforeEach(() => {
        fetchApi.mockReset().mockResolvedValue({
            data: {
                data: {
                    items: [review],
                    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                }
            }
        });
    });

    async function openRow() {
        renderWithProviders(<ReviewQueueSection />);
        await screen.findByText(review.content);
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
        expect(field).toHaveFocus();
        await settle();
        expect(sentDecisions()).toEqual([]);
    });

    it('should call the API with the trimmed reason', async () => {
        const field = await openRow();
        fireEvent.change(field, { target: { value: ' Nombra a un tercero ' } });

        fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));

        await waitFor(() =>
            expect(sentDecisions()).toEqual([
                expect.objectContaining({
                    body: { decision: 'REJECTED', reason: 'Nombra a un tercero' }
                })
            ])
        );
    });
});
