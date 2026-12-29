/**
 * @file MyVenueNotifications.test.tsx
 * @description "Avisos de locales" island (HOS-2266): follows and «Avisame»
 * subscriptions, the «En pausa» chip of a venue that dropped its plan, the empty and
 * error states and the unfollow / cancel flows behind the confirm dialog (which keep
 * working for a paused venue).
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyVenueNotifications } from '../../../src/components/account/MyVenueNotifications.client';

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { getProtected: vi.fn(), put: vi.fn(), delete: vi.fn() }
}));
vi.mock('../../../src/store/toast-store', () => ({ addToast: vi.fn() }));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const mockDelete = vi.mocked(apiClient.delete);

const VENUE = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';

function follow(overrides: Record<string, unknown> = {}) {
    return {
        id: '55555555-5555-4555-8555-555555555555',
        venueId: VENUE,
        venueName: 'La Bodega',
        venueSlug: 'la-bodega',
        paused: false,
        createdAt: '2026-12-01T10:00:00.000Z',
        ...overrides
    };
}

function subscription(overrides: Record<string, unknown> = {}) {
    return {
        id: '66666666-6666-4666-8666-666666666666',
        venueId: VENUE,
        venueName: 'La Bodega',
        venueSlug: 'la-bodega',
        eventId: EVENT,
        eventTitle: 'Noche de jazz',
        recurrence: 'weekly',
        date: null,
        weekday: 4,
        startTime: '21:00',
        paused: false,
        createdAt: '2026-12-01T10:00:00.000Z',
        ...overrides
    };
}

const mine = (follows: unknown[], eventSubscriptions: unknown[]) => ({
    ok: true as const,
    data: { follows, eventSubscriptions }
});

beforeEach(() => {
    vi.clearAllMocks();
});

describe('MyVenueNotifications', () => {
    it('lists the follows and the subscriptions with venue link, event title and schedule', async () => {
        // Arrange
        mockGet.mockResolvedValue(mine([follow()], [subscription()]) as never);

        // Act
        render(<MyVenueNotifications locale="es" />);

        // Assert
        expect(await screen.findByText('Noche de jazz')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'La Bodega' })).toHaveAttribute(
            'href',
            '/es/comer-y-salir/la-bodega/'
        );
        expect(screen.getByText(/Todos los jueves, 21:00/)).toBeInTheDocument();
        expect(mockGet).toHaveBeenCalledWith({ path: '/api/v1/protected/me/venue-notifications' });
    });

    it('shows a one-off event with its day and time', async () => {
        // Arrange
        mockGet.mockResolvedValue(
            mine(
                [],
                [subscription({ recurrence: 'once', date: '2099-12-31', weekday: null })]
            ) as never
        );

        // Act
        render(<MyVenueNotifications locale="es" />);

        // Assert
        expect(await screen.findByText(/31 de diciembre, 21:00/)).toBeInTheDocument();
    });

    it('shows the «En pausa» chip only on the paused rows', async () => {
        // Arrange
        mockGet.mockResolvedValue(
            mine([follow({ paused: true })], [subscription({ paused: false })]) as never
        );

        // Act
        render(<MyVenueNotifications locale="es" />);

        // Assert
        await screen.findByText('Noche de jazz');
        expect(screen.getAllByText('En pausa')).toHaveLength(1);
        // P-105: the row says what the pause means for the person.
        expect(
            screen.getByText('El local tiene los avisos en pausa: por ahora no te van a llegar.')
        ).toBeInTheDocument();
    });

    it('shows the empty state when there is nothing', async () => {
        // Arrange
        mockGet.mockResolvedValue(mine([], []) as never);

        // Act
        render(<MyVenueNotifications locale="es" />);

        // Assert
        expect(
            await screen.findByText('Todavía no seguís ningún local ni pediste avisos de eventos.')
        ).toBeInTheDocument();
    });

    it('shows an error state, never an empty one, when the load fails', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

        // Act
        render(<MyVenueNotifications locale="es" />);

        // Assert
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(
            screen.queryByText('Todavía no seguís ningún local ni pediste avisos de eventos.')
        ).not.toBeInTheDocument();
    });

    it('unfollows after the confirmation, also for a paused venue', async () => {
        // Arrange
        mockGet.mockResolvedValue(mine([follow({ paused: true })], []) as never);
        mockDelete.mockResolvedValue({ ok: true, data: { following: false } });
        render(<MyVenueNotifications locale="es" />);
        fireEvent.click(await screen.findByRole('button', { name: /^Dejar de seguir: La Bodega/ }));

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Dejar de seguir' }));

        // Assert
        await waitFor(() =>
            expect(mockDelete).toHaveBeenCalledWith({
                path: `/api/v1/protected/venues/${VENUE}/follow`
            })
        );
        await waitFor(() => expect(screen.queryByText('La Bodega')).not.toBeInTheDocument());
    });

    it('cancels a subscription after the confirmation', async () => {
        // Arrange
        mockGet.mockResolvedValue(mine([], [subscription()]) as never);
        mockDelete.mockResolvedValue({ ok: true, data: { subscribed: false } });
        render(<MyVenueNotifications locale="es" />);
        fireEvent.click(
            await screen.findByRole('button', { name: /^Cancelar aviso: Noche de jazz/ })
        );

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Cancelar aviso' }));

        // Assert
        await waitFor(() =>
            expect(mockDelete).toHaveBeenCalledWith({
                path: `/api/v1/protected/venues/${VENUE}/events/${EVENT}/subscription`
            })
        );
        await waitFor(() => expect(screen.queryByText('Noche de jazz')).not.toBeInTheDocument());
    });
});
