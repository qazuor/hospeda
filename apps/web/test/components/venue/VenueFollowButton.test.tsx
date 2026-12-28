/**
 * @file VenueFollowButton.test.tsx
 * @description «Seguir» island of the venue header (HOS-2266): state from the shared
 * `notification-state` call, follow / unfollow, the sign-in link for a guest, the
 * limit and error states and the hide-on-422 rule.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueFollowButton } from '../../../src/components/venue/VenueFollowButton.client';
import { resetVenueNotificationStore } from '../../../src/lib/venue/venue-notification-store';

vi.mock('../../../src/lib/auth-cache', () => ({
    resolveSession: vi.fn(async () => ({ isAuthenticated: true }))
}));
vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { getProtected: vi.fn(), put: vi.fn(), delete: vi.fn() }
}));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const mockPut = vi.mocked(apiClient.put);
const mockDelete = vi.mocked(apiClient.delete);

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const SIGN_IN = '/es/auth/signin/?redirect=/es/comer-y-salir/x/';

const state = (following: boolean) => ({
    ok: true as const,
    data: { following, subscribedEventIds: [] }
});

function renderIsland() {
    return render(
        <VenueFollowButton
            venueId={VENUE_ID}
            locale="es"
            signInHref={SIGN_IN}
        />
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    resetVenueNotificationStore();
});

describe('VenueFollowButton', () => {
    it('reads the state once and shows «Seguir» for a visitor who does not follow', async () => {
        // Arrange
        mockGet.mockResolvedValue(state(false));

        // Act
        renderIsland();

        // Assert
        const button = await screen.findByRole('button', { name: 'Seguir' });
        await waitFor(() => expect(button).toBeEnabled());
        expect(mockGet).toHaveBeenCalledTimes(1);
        expect(mockGet).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE_ID}/notification-state`
        });
        expect(button).toHaveAttribute('aria-pressed', 'false');
    });

    it('shows «Siguiendo» for a visitor who follows', async () => {
        // Arrange
        mockGet.mockResolvedValue(state(true));

        // Act
        renderIsland();

        // Assert
        const button = await screen.findByRole('button', { name: 'Siguiendo' });
        expect(button).toHaveAttribute('aria-pressed', 'true');
    });

    it('follows with a PUT and flips to «Siguiendo»', async () => {
        // Arrange
        mockGet.mockResolvedValue(state(false));
        mockPut.mockResolvedValue({ ok: true, data: { following: true } });
        renderIsland();
        const button = await screen.findByRole('button', { name: 'Seguir' });
        await waitFor(() => expect(button).toBeEnabled());

        // Act
        fireEvent.click(button);

        // Assert
        await screen.findByRole('button', { name: 'Siguiendo' });
        expect(mockPut).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE_ID}/follow`
        });
    });

    it('unfollows with a DELETE and flips back to «Seguir»', async () => {
        // Arrange
        mockGet.mockResolvedValue(state(true));
        mockDelete.mockResolvedValue({ ok: true, data: { following: false } });
        renderIsland();
        const button = await screen.findByRole('button', { name: 'Siguiendo' });
        await waitFor(() => expect(button).toBeEnabled());

        // Act
        fireEvent.click(button);

        // Assert
        await screen.findByRole('button', { name: 'Seguir' });
        expect(mockDelete).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE_ID}/follow`
        });
    });

    it('is a sign-in link that returns to the listing for a visitor without session', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 401, message: 'no' } });

        // Act
        renderIsland();

        // Assert
        const link = await screen.findByRole('link', { name: 'Seguir' });
        expect(link).toHaveAttribute('href', SIGN_IN);
        expect(mockPut).not.toHaveBeenCalled();
    });

    it('shows the limit message and keeps the button on LIMIT_REACHED', async () => {
        // Arrange
        mockGet.mockResolvedValue(state(false));
        mockPut.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'x', code: 'LIMIT_REACHED' }
        });
        renderIsland();
        const button = await screen.findByRole('button', { name: 'Seguir' });
        await waitFor(() => expect(button).toBeEnabled());

        // Act
        fireEvent.click(button);

        // Assert
        expect(await screen.findByRole('alert')).toHaveTextContent(/máximo de locales/);
        expect(screen.getByRole('button', { name: 'Seguir' })).toBeInTheDocument();
    });

    it('shows a generic error and keeps the state on a failed PUT', async () => {
        // Arrange
        mockGet.mockResolvedValue(state(false));
        mockPut.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });
        renderIsland();
        const button = await screen.findByRole('button', { name: 'Seguir' });
        await waitFor(() => expect(button).toBeEnabled());

        // Act
        fireEvent.click(button);

        // Assert
        expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos guardar/);
        expect(screen.getByRole('button', { name: 'Seguir' })).toHaveAttribute(
            'aria-pressed',
            'false'
        );
    });

    it('hides the button when the API answers NOTIFICATIONS_NOT_AVAILABLE (plan changed under a cached page)', async () => {
        // Arrange
        mockGet.mockResolvedValue(state(false));
        mockPut.mockResolvedValue({
            ok: false,
            error: {
                status: 422,
                message: 'x',
                code: 'VALIDATION_ERROR',
                reason: 'NOTIFICATIONS_NOT_AVAILABLE'
            }
        });
        const { container } = renderIsland();
        const button = await screen.findByRole('button', { name: 'Seguir' });
        await waitFor(() => expect(button).toBeEnabled());

        // Act
        fireEvent.click(button);

        // Assert
        await waitFor(() => expect(container.firstChild).toBeNull());
    });

    it('renders nothing when the state call says the venue is not notifiable', async () => {
        // Arrange
        mockGet.mockResolvedValue({
            ok: false,
            error: { status: 422, message: 'x', details: { reason: 'NOTIFICATIONS_NOT_AVAILABLE' } }
        });

        // Act
        const { container } = renderIsland();

        // Assert
        await waitFor(() => expect(mockGet).toHaveBeenCalled());
        await waitFor(() => expect(container.firstChild).toBeNull());
    });
});
