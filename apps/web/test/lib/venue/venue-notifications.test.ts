/**
 * @file venue-notifications.test.ts
 * @description The venue notification HTTP client and failure classifier
 * (HOS-2266): full paths, verbs and the mapping of every refusal the islands render.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { getProtected: vi.fn(), put: vi.fn(), delete: vi.fn() }
}));

import { apiClient } from '../../../src/lib/api/client';
import {
    classifyVenueNotificationFailure,
    venueNotificationsApi
} from '../../../src/lib/venue/venue-notifications';

const VENUE = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
    vi.clearAllMocks();
});

describe('classifyVenueNotificationFailure', () => {
    it('reads NOTIFICATIONS_NOT_AVAILABLE from error.reason', () => {
        // Arrange
        const error = {
            status: 422,
            message: 'x',
            code: 'VALIDATION_ERROR',
            reason: 'NOTIFICATIONS_NOT_AVAILABLE'
        };

        // Act / Assert
        expect(classifyVenueNotificationFailure({ error })).toBe('unavailable');
    });

    it('reads NOTIFICATIONS_NOT_AVAILABLE from error.details.reason when reason is absent', () => {
        // Arrange
        const error = {
            status: 422,
            message: 'x',
            code: 'VALIDATION_ERROR',
            details: { reason: 'NOTIFICATIONS_NOT_AVAILABLE' }
        };

        // Act / Assert
        expect(classifyVenueNotificationFailure({ error })).toBe('unavailable');
    });

    it.each([
        [
            'LIMIT_REACHED code',
            { status: 403, message: 'x', code: 'LIMIT_REACHED' },
            'limit-reached'
        ],
        [
            'a cap reason',
            { status: 403, message: 'x', reason: 'VENUE_FOLLOWS_CAP_REACHED' },
            'limit-reached'
        ],
        [
            'EMAIL_NOT_VERIFIED',
            { status: 403, message: 'x', code: 'EMAIL_NOT_VERIFIED' },
            'email-not-verified'
        ],
        ['401', { status: 401, message: 'x' }, 'sign-in'],
        ['404', { status: 404, message: 'x' }, 'not-found'],
        ['429', { status: 429, message: 'x' }, 'rate-limited'],
        ['500', { status: 500, message: 'x' }, 'error']
    ])('maps %s', (_name, error, expected) => {
        // Act / Assert
        expect(classifyVenueNotificationFailure({ error })).toBe(expected);
    });
});

describe('venueNotificationsApi', () => {
    it('uses the full protected paths and the right verbs', async () => {
        // Arrange
        vi.mocked(apiClient.getProtected).mockResolvedValue({ ok: true, data: {} } as never);
        vi.mocked(apiClient.put).mockResolvedValue({ ok: true, data: {} } as never);
        vi.mocked(apiClient.delete).mockResolvedValue({ ok: true, data: {} } as never);

        // Act
        await venueNotificationsApi.getState({ venueId: VENUE });
        await venueNotificationsApi.follow({ venueId: VENUE });
        await venueNotificationsApi.unfollow({ venueId: VENUE });
        await venueNotificationsApi.subscribe({ venueId: VENUE, eventId: EVENT });
        await venueNotificationsApi.unsubscribe({ venueId: VENUE, eventId: EVENT });
        await venueNotificationsApi.listMine();
        await venueNotificationsApi.getFollowerSummary({ venueId: VENUE });

        // Assert
        expect(apiClient.getProtected).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE}/notification-state`
        });
        expect(apiClient.put).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE}/follow`
        });
        expect(apiClient.delete).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE}/follow`
        });
        expect(apiClient.put).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE}/events/${EVENT}/subscription`
        });
        expect(apiClient.delete).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE}/events/${EVENT}/subscription`
        });
        expect(apiClient.getProtected).toHaveBeenCalledWith({
            path: '/api/v1/protected/me/venue-notifications'
        });
        expect(apiClient.getProtected).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE}/followers/summary`
        });
    });
});
