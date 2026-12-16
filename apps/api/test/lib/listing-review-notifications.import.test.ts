/**
 * Regression (HOS-3050): the moderate routes import `listing-review-notifications`
 * at load time, and dozens of suites mock `@repo/db` WITHOUT `venues`,
 * `experiences` or the review models. A table read at module scope turned all of them into
 * "No 'venues' export is defined on the mock" load failures.
 *
 * @module test/lib/listing-review-notifications.import
 */

import { describe, expect, it, vi } from 'vitest';

const { mockTrySend } = vi.hoisted(() => ({ mockTrySend: vi.fn() }));

vi.mock('@repo/db', () => ({ getDb: () => ({}), users: {} }));
vi.mock('../../src/utils/notification-helper', () => ({ trySendNotification: mockTrySend }));
vi.mock('../../src/services/notification-recipient-locale', () => ({
    resolveRecipientLocale: vi.fn()
}));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

describe('listing-review-notifications under an @repo/db mock without the listing tables', () => {
    it('imports without touching the tables and swallows the failed lookup', async () => {
        // Act: the import itself must not throw
        const { notifyListingReviewPublished } = await import(
            '../../src/lib/listing-review-notifications.js'
        );

        // Assert: the send path degrades to silence
        await expect(
            notifyListingReviewPublished({
                vertical: 'venue' as never,
                reviewId: '11111111-1111-4111-8111-111111111111'
            })
        ).resolves.toBeUndefined();
        expect(mockTrySend).not.toHaveBeenCalled();
    });
});
