/**
 * @file venue-notification-store.test.ts
 * @description The page-level notification state cache (HOS-2266): one
 * `notification-state` call per venue however many islands ask, and the mapping
 * of the answers (guest, unavailable, error, ready).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { getProtected: vi.fn(), put: vi.fn(), delete: vi.fn() }
}));

vi.mock('../../../src/lib/auth-cache', () => ({ resolveSession: vi.fn() }));

import { apiClient } from '../../../src/lib/api/client';
import { resolveSession } from '../../../src/lib/auth-cache';
import {
    ensureVenueNotificationState,
    getVenueNotificationSnapshot,
    resetVenueNotificationStore,
    setVenueEventSubscribed,
    setVenueFollowing
} from '../../../src/lib/venue/venue-notification-store';

const mockSession = vi.mocked(resolveSession);
const mockGet = vi.mocked(apiClient.getProtected);
const VENUE = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
    vi.clearAllMocks();
    resetVenueNotificationStore();
    mockSession.mockResolvedValue({ isAuthenticated: true } as never);
});

describe('ensureVenueNotificationState', () => {
    it('makes ONE call for twelve concurrent readers and none afterwards', async () => {
        // Arrange
        mockGet.mockResolvedValue({
            ok: true,
            data: { following: true, subscribedEventIds: [EVENT] }
        });

        // Act
        await Promise.all(
            Array.from({ length: 12 }, () => ensureVenueNotificationState({ venueId: VENUE }))
        );
        await ensureVenueNotificationState({ venueId: VENUE });

        // Assert
        expect(mockGet).toHaveBeenCalledTimes(1);
        expect(getVenueNotificationSnapshot({ venueId: VENUE })).toEqual({
            status: 'ready',
            following: true,
            subscribedEventIds: [EVENT],
            unsendableEventIds: [],
            reminderDates: {}
        });
    });

    it('stores a signed-out visitor as a guest without calling the protected endpoint', async () => {
        mockSession.mockResolvedValue({ isAuthenticated: false } as never);

        await ensureVenueNotificationState({ venueId: VENUE });

        expect(getVenueNotificationSnapshot({ venueId: VENUE }).status).toBe('guest');
        expect(mockGet).not.toHaveBeenCalled();
    });

    it('still asks the API when the session could not be read', async () => {
        mockSession.mockResolvedValue({ isAuthenticated: false, failed: true } as never);
        mockGet.mockResolvedValue({ ok: false, error: { status: 500, message: 'no' } });

        await ensureVenueNotificationState({ venueId: VENUE });

        expect(mockGet).toHaveBeenCalledTimes(1);
        expect(getVenueNotificationSnapshot({ venueId: VENUE }).status).toBe('error');
    });

    it('stores a 401 as a guest', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 401, message: 'no' } });

        // Act
        await ensureVenueNotificationState({ venueId: VENUE });

        // Assert
        expect(getVenueNotificationSnapshot({ venueId: VENUE }).status).toBe('guest');
    });

    it('stores a 422 NOTIFICATIONS_NOT_AVAILABLE and a 404 as missing', async () => {
        // Arrange
        mockGet.mockResolvedValueOnce({
            ok: false,
            error: { status: 422, message: 'x', reason: 'NOTIFICATIONS_NOT_AVAILABLE' }
        });
        mockGet.mockResolvedValueOnce({ ok: false, error: { status: 404, message: 'x' } });

        // Act
        await ensureVenueNotificationState({ venueId: VENUE });
        await ensureVenueNotificationState({ venueId: 'other' });

        // Assert
        expect(getVenueNotificationSnapshot({ venueId: VENUE }).status).toBe('unavailable');
        expect(getVenueNotificationSnapshot({ venueId: 'other' }).status).toBe('missing');
    });

    it('stores any other failure as error', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

        // Act
        await ensureVenueNotificationState({ venueId: VENUE });

        // Assert
        expect(getVenueNotificationSnapshot({ venueId: VENUE }).status).toBe('error');
    });
});

describe('writers', () => {
    it('keeps follow and subscriptions independent', () => {
        // Arrange / Act
        setVenueEventSubscribed({ venueId: VENUE, eventId: EVENT, subscribed: true });
        const afterSubscribe = getVenueNotificationSnapshot({ venueId: VENUE });
        setVenueFollowing({ venueId: VENUE, following: true });
        const afterFollow = getVenueNotificationSnapshot({ venueId: VENUE });
        setVenueEventSubscribed({ venueId: VENUE, eventId: EVENT, subscribed: false });
        const afterCancel = getVenueNotificationSnapshot({ venueId: VENUE });

        // Assert
        expect(afterSubscribe).toMatchObject({ following: false, subscribedEventIds: [EVENT] });
        expect(afterFollow).toMatchObject({ following: true, subscribedEventIds: [EVENT] });
        expect(afterCancel).toMatchObject({ following: true, subscribedEventIds: [] });
    });
});
