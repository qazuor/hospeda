/**
 * The host trade eligibility read considers every accommodation the host owns
 * (HOS-3963, AC-F1-9.18): with 25 listings the answer is built from all 25,
 * not from the default page's 20.
 */

import type { AccommodationModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkCanViewHostTrade } from '../../../src/services/hostTrade/host-trade.permissions';
import { HostTradeService } from '../../../src/services/hostTrade/host-trade.service';
import type { Actor } from '../../../src/types';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

vi.mock('../../../src/services/hostTrade/host-trade.permissions', () => ({
    checkCanViewHostTrade: vi.fn()
}));

const HOST_ID = '11111111-1111-4111-8111-111111111111';
const DEST_ID = '22222222-2222-4222-8222-222222222222';

function makeAccommodation(destinationId: string, ownerId: string) {
    return { id: `acc-${destinationId}-${Math.random()}`, destinationId, ownerId };
}

function makeTrade() {
    return { id: `trade-${Math.random()}`, destinationId: DEST_ID, categories: [] };
}

function buildService(accommodations: unknown[]) {
    const model = {
        ...createModelMock(['findForHost']),
        hydrateCategories: vi.fn().mockResolvedValue(new Map()),
        findForHost: vi.fn().mockResolvedValue([])
    };
    const accommodationModel = {
        ...createModelMock(),
        findAllRows: vi.fn().mockResolvedValue(accommodations)
    };
    const service = new HostTradeService(
        { logger: createLoggerMock() },
        model as never,
        accommodationModel as unknown as AccommodationModel
    );
    return { service, model, accommodationModel };
}

const hostActor: Actor = {
    id: HOST_ID,
    roles: [RoleEnum.USER],
    permissions: [PermissionEnum.HOST_TRADE_VIEW]
};

describe('HostTradeService.listForHost over twenty accommodations', () => {
    beforeEach(() => {
        vi.mocked(checkCanViewHostTrade).mockReturnValue(undefined);
    });

    it('considers all 25 accommodations when the host owns 25', async () => {
        // Arrange: 25 accommodations across one destination, the destination
        // has trades to hand back.
        const listings = Array.from({ length: 25 }, () => makeAccommodation(DEST_ID, HOST_ID));
        const trades = [makeTrade()];
        const model = {
            ...createModelMock(['findForHost']),
            hydrateCategories: vi.fn().mockResolvedValue(new Map()),
            findForHost: vi.fn().mockResolvedValue(trades)
        };
        const accommodationModel = {
            ...createModelMock(),
            findAllRows: vi.fn().mockResolvedValue(listings)
        };
        const service = new HostTradeService(
            { logger: createLoggerMock() },
            model as never,
            accommodationModel as unknown as AccommodationModel
        );

        // Act
        const result = await service.listForHost(hostActor);

        // Assert
        expect(result.error).toBeUndefined();
        expect(accommodationModel.findAllRows).toHaveBeenCalledTimes(1);
        expect(result.data?.trades).toHaveLength(trades.length);
    });

    it('reads the host set whole: bounded findAllRows with the soft-delete condition', async () => {
        // Arrange
        const { service, accommodationModel } = buildService([]);

        // Act
        const result = await service.listForHost(hostActor);

        // Assert: the empty answer comes after a whole-set read, not a page.
        expect(result.data?.trades).toEqual([]);
        expect(accommodationModel.findAllRows).toHaveBeenCalledWith({
            where: { ownerId: hostActor.id, deletedAt: null },
            maxRows: 2000,
            tx: undefined
        });
    });
});
