/**
 * @file VenueFollowersCard.test.tsx
 * @description Owner «Seguidores» card (HOS-2266): the exact numbers, the locked state
 * on a 403 (no plan names, with a link to the pricing page) and the failure state that
 * is never shown as a zero.
 */

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueFollowersCard } from '../../../src/components/venue/VenueFollowersCard.client';

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { getProtected: vi.fn() }
}));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const VENUE = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
    vi.clearAllMocks();
});

describe('VenueFollowersCard', () => {
    it('shows the exact follower and subscriber numbers and nothing personal', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: true, data: { followers: 37, eventSubscribers: 12 } });

        // Act
        render(
            <VenueFollowersCard
                listingId={VENUE}
                locale="es"
            />
        );

        // Assert
        expect(await screen.findByTestId('venue-followers-count')).toHaveTextContent('37');
        expect(screen.getByTestId('venue-subscribers-count')).toHaveTextContent('12');
        expect(mockGet).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE}/followers/summary`
        });
        expect(screen.getByTestId('venue-followers-card').textContent).not.toMatch(/@/);
    });

    it('shows zero as a number when the venue has no followers yet', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: true, data: { followers: 0, eventSubscribers: 0 } });

        // Act
        render(
            <VenueFollowersCard
                listingId={VENUE}
                locale="es"
            />
        );

        // Assert
        expect(await screen.findByTestId('venue-followers-count')).toHaveTextContent('0');
    });

    it('shows the locked state with a pricing link and no plan names on a 403', async () => {
        // Arrange
        mockGet.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'x', code: 'ENTITLEMENT_REQUIRED' }
        });

        // Act
        render(
            <VenueFollowersCard
                listingId={VENUE}
                locale="es"
            />
        );

        // Assert
        const locked = await screen.findByTestId('venue-followers-locked');
        expect(screen.queryByTestId('venue-followers-count')).not.toBeInTheDocument();
        expect(locked.textContent).not.toMatch(/\b(basico|básico|pro|premium|profesional)\b/i);
        expect(screen.getByRole('link', { name: 'Ver planes' })).toHaveAttribute('href');
    });

    it('shows a failure, never a zero, on any other error', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

        // Act
        render(
            <VenueFollowersCard
                listingId={VENUE}
                locale="es"
            />
        );

        // Assert
        expect(await screen.findByTestId('venue-followers-error')).toBeInTheDocument();
        expect(screen.queryByTestId('venue-followers-count')).not.toBeInTheDocument();
    });
});
