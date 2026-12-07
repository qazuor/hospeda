/**
 * Unit tests for `getCallCountInRange` (HOS-2783 spec 6.4).
 *
 * The storage layer is mocked: these tests pin the half-open range handed to it,
 * the statuses, and the rejection of an empty or inverted range. That a row at
 * exactly `to` is excluded is the storage layer's `lt(created_at, until)`
 * (`buildConditions`), which this file pins by asserting `to` is passed as the
 * exclusive bound unchanged.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/storage/index.js', () => ({
    countAiUsageForUserFeatureMonth: vi.fn()
}));

import * as storageModule from '../../../src/storage/index.js';
import {
    getCallCountInRange,
    InvalidCountRangeError
} from '../../../src/usage/reporting/call-count-in-range.js';
import { getMonthlyCallCount } from '../../../src/usage/reporting/monthly-call-count.js';

const mockCount = storageModule.countAiUsageForUserFeatureMonth as ReturnType<typeof vi.fn>;

const FROM = new Date('2026-11-10T03:00:00.000Z');
const TO = new Date('2026-12-10T03:00:00.000Z');

describe('getCallCountInRange', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('passes the range unchanged as [from, to) with the value-delivering statuses', async () => {
        // Arrange
        mockCount.mockResolvedValue(12);

        // Act
        const result = await getCallCountInRange({
            userId: 'u-1',
            features: ['whatsapp_assistant'],
            range: { from: FROM, to: TO }
        });

        // Assert
        expect(result).toBe(12);
        expect(mockCount).toHaveBeenCalledTimes(1);
        expect(mockCount).toHaveBeenCalledWith({
            userId: 'u-1',
            features: ['whatsapp_assistant'],
            monthStart: FROM,
            monthEnd: TO,
            statuses: ['success', 'fallback']
        });
    });

    it('forwards keyedBy only when given', async () => {
        mockCount.mockResolvedValue(0);

        await getCallCountInRange({
            userId: 'u-1',
            features: ['chat'],
            range: { from: FROM, to: TO },
            keyedBy: 'consumer'
        });

        expect(mockCount.mock.calls[0]?.[0]).toMatchObject({ keyedBy: 'consumer' });
    });

    it('throws InvalidCountRangeError when from equals to (empty range)', async () => {
        await expect(
            getCallCountInRange({
                userId: 'u-1',
                features: ['chat'],
                range: { from: FROM, to: new Date(FROM) }
            })
        ).rejects.toBeInstanceOf(InvalidCountRangeError);
        expect(mockCount).not.toHaveBeenCalled();
    });

    it('throws InvalidCountRangeError when from is after to', async () => {
        await expect(
            getCallCountInRange({
                userId: 'u-1',
                features: ['chat'],
                range: { from: TO, to: FROM }
            })
        ).rejects.toBeInstanceOf(InvalidCountRangeError);
    });

    it('AC-25: getMonthlyCallCount delegates with the Argentina calendar month', async () => {
        mockCount.mockResolvedValue(5);

        const result = await getMonthlyCallCount({
            userId: 'u-1',
            features: ['text_improve'],
            now: new Date('2026-12-15T12:00:00.000Z')
        });

        expect(result).toBe(5);
        expect(mockCount).toHaveBeenCalledWith(
            expect.objectContaining({
                monthStart: new Date('2026-12-01T03:00:00.000Z'),
                monthEnd: new Date('2027-01-01T03:00:00.000Z'),
                statuses: ['success', 'fallback']
            })
        );
    });
});
