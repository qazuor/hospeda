/**
 * Unit tests for `getMonthlyCallCount` (SPEC-173 T-031).
 *
 * Coverage:
 *   - Resolves the correct UTC month range from `now`.
 *   - Passes `statuses: ['success', 'fallback']` to `countAiUsageForUserFeatureMonth`.
 *   - Returns the count returned by the storage layer.
 *   - Returns 0 when the storage layer returns 0 (no usage).
 *   - Correctly derives year/month from a UTC `now` value (handles month boundaries
 *     and year rollovers).
 *
 * The storage layer (`countAiUsageForUserFeatureMonth`) is fully mocked via
 * `vi.mock` — no real database connection is required.
 *
 * @module test/monthly-call-count
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Mock storage BEFORE importing modules under test (Vitest requirement)
// ---------------------------------------------------------------------------

vi.mock('../src/storage/index.js', () => ({
    countAiUsageForUserFeatureMonth: vi.fn()
}));

import * as storageModule from '../src/storage/index.js';
import { getMonthlyCallCount } from '../src/usage/reporting/monthly-call-count.js';

const mockCountAiUsageForUserFeatureMonth =
    storageModule.countAiUsageForUserFeatureMonth as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('getMonthlyCallCount', () => {
    const USER_ID = 'user-abc-123';
    const FEATURE = 'text_improve';

    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('when usage exists for the current month', () => {
        it('should return the count from the storage layer', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(7);
            const now = new Date('2026-06-15T10:30:00Z');

            // Act
            const result = await getMonthlyCallCount({ userId: USER_ID, features: [FEATURE], now });

            // Assert
            expect(result).toBe(7);
        });

        it('should pass only success and fallback statuses to the storage layer', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(3);
            const now = new Date('2026-06-15T10:30:00Z');

            // Act
            await getMonthlyCallCount({ userId: USER_ID, features: [FEATURE], now });

            // Assert: storage layer is called with the correct status filter
            expect(mockCountAiUsageForUserFeatureMonth).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: USER_ID,
                    features: [FEATURE],
                    statuses: ['success', 'fallback']
                })
            );
        });
    });

    describe('quota key column (HOS-2095)', () => {
        it('omits keyedBy (storage default user_id) when the caller does not pass it', async () => {
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(0);
            await getMonthlyCallCount({
                userId: USER_ID,
                features: [FEATURE],
                now: new Date('2026-11-09T00:00:00Z')
            });
            expect(mockCountAiUsageForUserFeatureMonth.mock.calls[0]?.[0]).not.toHaveProperty(
                'keyedBy'
            );
        });

        it('forwards keyedBy=consumer to the storage layer', async () => {
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(2);
            const result = await getMonthlyCallCount({
                userId: USER_ID,
                features: ['chat'],
                now: new Date('2026-11-09T00:00:00Z'),
                keyedBy: 'consumer'
            });
            expect(result).toBe(2);
            expect(mockCountAiUsageForUserFeatureMonth).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: USER_ID,
                    features: ['chat'],
                    keyedBy: 'consumer'
                })
            );
        });
    });

    describe('when no usage exists for the current month', () => {
        it('should return 0', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(0);
            const now = new Date('2026-06-01T00:00:00Z');

            // Act
            const result = await getMonthlyCallCount({ userId: USER_ID, features: [FEATURE], now });

            // Assert
            expect(result).toBe(0);
        });
    });

    describe('Argentina month boundary resolution (HOS-2674 D-2)', () => {
        it('should derive the June 2026 window (AC-1.5)', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(0);
            const now = new Date('2026-06-15T12:00:00Z');

            // Act
            await getMonthlyCallCount({ userId: USER_ID, features: [FEATURE], now });

            // Assert: the exact instants passed to storage
            expect(mockCountAiUsageForUserFeatureMonth).toHaveBeenCalledWith(
                expect.objectContaining({
                    monthStart: new Date('2026-06-01T03:00:00.000Z'),
                    monthEnd: new Date('2026-07-01T03:00:00.000Z')
                })
            );
        });

        it('should roll December over to January (AC-1.4)', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(0);
            const now = new Date('2027-01-01T01:00:00Z');

            // Act
            await getMonthlyCallCount({ userId: USER_ID, features: [FEATURE], now });

            // Assert: the exact instants passed to storage
            expect(mockCountAiUsageForUserFeatureMonth).toHaveBeenCalledWith(
                expect.objectContaining({
                    monthStart: new Date('2026-12-01T03:00:00.000Z'),
                    monthEnd: new Date('2027-01-01T03:00:00.000Z')
                })
            );
        });

        it('should still be November at 2026-11-30T23:45-03:00 (AC-1.1)', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(0);
            const now = new Date('2026-12-01T02:45:00Z');

            // Act
            await getMonthlyCallCount({ userId: USER_ID, features: [FEATURE], now });

            // Assert: the exact instants passed to storage
            expect(mockCountAiUsageForUserFeatureMonth).toHaveBeenCalledWith(
                expect.objectContaining({
                    monthStart: new Date('2026-11-01T03:00:00.000Z'),
                    monthEnd: new Date('2026-12-01T03:00:00.000Z')
                })
            );
        });

        it('should be December at 2026-12-01T00:30-03:00 (AC-1.2)', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(0);
            const now = new Date('2026-12-01T03:30:00Z');

            // Act
            await getMonthlyCallCount({ userId: USER_ID, features: [FEATURE], now });

            // Assert: the exact instants passed to storage
            expect(mockCountAiUsageForUserFeatureMonth).toHaveBeenCalledWith(
                expect.objectContaining({
                    monthStart: new Date('2026-12-01T03:00:00.000Z')
                })
            );
        });
    });

    describe('multiple features (HOS-2674 D-1)', () => {
        it('should forward the whole features list to storage', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(9);
            const now = new Date('2026-06-15T00:00:00Z');

            // Act
            const result = await getMonthlyCallCount({
                userId: USER_ID,
                features: ['chat', 'chat_venue', 'chat_experience'],
                keyedBy: 'consumer',
                now
            });

            // Assert
            expect(result).toBe(9);
            expect(mockCountAiUsageForUserFeatureMonth).toHaveBeenCalledWith(
                expect.objectContaining({
                    features: ['chat', 'chat_venue', 'chat_experience'],
                    keyedBy: 'consumer'
                })
            );
        });
    });

    describe('forwarding userId and feature to storage', () => {
        it('should forward userId and feature unchanged', async () => {
            // Arrange
            mockCountAiUsageForUserFeatureMonth.mockResolvedValue(2);
            const now = new Date('2026-06-15T00:00:00Z');

            // Act
            await getMonthlyCallCount({ userId: 'specific-user-id', features: ['chat'], now });

            // Assert
            expect(mockCountAiUsageForUserFeatureMonth).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'specific-user-id',
                    features: ['chat']
                })
            );
        });
    });
});
