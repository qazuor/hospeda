/**
 * The public provider contact counter sums every provider listing the owner
 * has (HOS-3963, AC-F1-9.18): with 25 oficios the counter considers all 25,
 * not the default page's 20.
 */

import type { EntityInteractionModel, HostTradeModel } from '@repo/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderContactService } from '../../../src/services/providerContact/providerContact.service';

const OWNER_ID = '770e8400-e29b-41d4-a716-446655440000';

function makeTrade(index: number) {
    return { id: `trade-${index}`, ownerUserId: OWNER_ID, deletedAt: null };
}

describe('ProviderContactService.getOwnerContactStats over twenty listings', () => {
    const getLifetimeContactTotal = vi.fn();
    const getMeasurementStart = vi.fn();
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
    let findAllRows: ReturnType<typeof vi.fn>;
    let service: ProviderContactService;

    beforeEach(() => {
        vi.clearAllMocks();
        findAllRows = vi.fn();
        service = new ProviderContactService({
            logger: logger as never,
            model: {
                getLifetimeContactTotal,
                getMeasurementStart
            } as unknown as EntityInteractionModel,
            tradeModel: { findAllRows } as unknown as HostTradeModel
        });
    });

    it('hands all 25 owned listings to the counter when the owner has 25', async () => {
        // Arrange
        const owned = Array.from({ length: 25 }, (_, index) => makeTrade(index));
        findAllRows.mockResolvedValue(owned);
        getLifetimeContactTotal.mockResolvedValue(40);
        getMeasurementStart.mockResolvedValue(new Date('2026-12-01T10:00:00.000Z'));

        // Act
        const stats = await service.getOwnerContactStats({ ownerUserId: OWNER_ID });

        // Assert
        expect(stats).toEqual({ total: 40, measuredSince: '2026-12-01T10:00:00.000Z' });
        const ids = (
            getLifetimeContactTotal.mock.calls[0]?.[0] as { entityIds: string[] } | undefined
        )?.entityIds;
        expect(ids).toHaveLength(25);
    });

    it('reads the owner set whole with the soft-delete condition in the query', async () => {
        // Arrange
        findAllRows.mockResolvedValue([]);

        // Act
        const stats = await service.getOwnerContactStats({ ownerUserId: OWNER_ID });

        // Assert: bounded `findAllRows` with the not-deleted condition explicit,
        // not the paginated `findAll` that capped the counter at 20.
        expect(stats).toBeNull();
        expect(findAllRows).toHaveBeenCalledWith({
            where: { ownerUserId: OWNER_ID, deletedAt: null },
            maxRows: 2000
        });
    });
});
