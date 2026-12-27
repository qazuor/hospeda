import type { EntityInteractionModel, HostTradeModel } from '@repo/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderContactService } from '../../../src/services/providerContact/providerContact.service';

const PROVIDER_ID = '550e8400-e29b-41d4-a716-446655440000';
const OWNER_ID = '770e8400-e29b-41d4-a716-446655440000';
const VIEWER_ID = '880e8400-e29b-41d4-a716-446655440000';

const activeTrade = {
    id: PROVIDER_ID,
    isActive: true,
    revokedAt: null,
    deletedAt: null,
    ownerUserId: OWNER_ID
};

describe('ProviderContactService (HOS-920)', () => {
    const insertInteraction = vi.fn();
    const getLifetimeContactTotal = vi.fn();
    const getMeasurementStart = vi.fn();
    const findOne = vi.fn();
    const findAllRows = vi.fn();
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
    let service: ProviderContactService;

    beforeEach(() => {
        vi.clearAllMocks();
        insertInteraction.mockResolvedValue({ id: 'row' });
        findOne.mockResolvedValue(activeTrade);
        service = new ProviderContactService({
            logger: logger as never,
            model: {
                insertInteraction,
                getLifetimeContactTotal,
                getMeasurementStart
            } as unknown as EntityInteractionModel,
            tradeModel: { findOne, findAllRows } as unknown as HostTradeModel
        });
    });

    describe('recordContactClick', () => {
        it('stores one HOST_TRADE row keyed by the account key', async () => {
            const result = await service.recordContactClick({
                providerId: PROVIDER_ID,
                actorUserId: VIEWER_ID,
                accountKey: 'acct-key'
            });

            expect(result).toEqual({ recorded: true });
            expect(insertInteraction).toHaveBeenCalledWith({
                entityType: 'HOST_TRADE',
                entityId: PROVIDER_ID,
                kind: 'PROVIDER_CONTACT_CLICK',
                visitorHash: 'acct-key'
            });
        });

        it.each([
            ['is unknown', null, 'PROVIDER_NOT_FOUND'],
            ['is soft deleted', { ...activeTrade, deletedAt: new Date() }, 'PROVIDER_NOT_FOUND'],
            ['is inactive', { ...activeTrade, isActive: false }, 'PROVIDER_INACTIVE'],
            ['was revoked', { ...activeTrade, revokedAt: new Date() }, 'PROVIDER_INACTIVE']
        ])('drops the tap when the provider %s', async (_name, trade, reason) => {
            findOne.mockResolvedValue(trade);

            const result = await service.recordContactClick({
                providerId: PROVIDER_ID,
                actorUserId: VIEWER_ID,
                accountKey: 'k'
            });

            expect(result).toEqual({ recorded: false, reason });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it("drops the provider's own tap (self-click counts zero)", async () => {
            const result = await service.recordContactClick({
                providerId: PROVIDER_ID,
                actorUserId: OWNER_ID,
                accountKey: 'k'
            });

            expect(result).toEqual({ recorded: false, reason: 'OWNER_INTERACTION' });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it('returns DB_ERROR and never throws or logs the account key', async () => {
            insertInteraction.mockRejectedValue(new Error('db down'));

            const result = await service.recordContactClick({
                providerId: PROVIDER_ID,
                actorUserId: VIEWER_ID,
                accountKey: 'secret-key'
            });

            expect(result).toEqual({ recorded: false, reason: 'DB_ERROR' });
            expect(JSON.stringify(logger.error.mock.calls)).not.toContain('secret-key');
        });
    });

    describe('getOwnerContactStats', () => {
        it('sums only the caller-owned listings and reports when measuring began', async () => {
            // HOS-3963: the owner set is read whole through a bounded
            // `findAllRows`, with soft-deleted rows excluded in the query.
            findAllRows.mockResolvedValue([activeTrade, { ...activeTrade, id: 'trade-2' }]);
            getLifetimeContactTotal.mockResolvedValue(9);
            getMeasurementStart.mockResolvedValue(new Date('2026-12-01T10:00:00.000Z'));

            const stats = await service.getOwnerContactStats({ ownerUserId: OWNER_ID });

            expect(findAllRows).toHaveBeenCalledWith({
                where: { ownerUserId: OWNER_ID, deletedAt: null },
                maxRows: 2000
            });
            expect(getLifetimeContactTotal).toHaveBeenCalledWith({
                entityType: 'HOST_TRADE',
                kind: 'PROVIDER_CONTACT_CLICK',
                entityIds: [PROVIDER_ID, 'trade-2']
            });
            expect(stats).toEqual({ total: 9, measuredSince: '2026-12-01T10:00:00.000Z' });
        });

        it('returns null when the caller owns no provider listing', async () => {
            findAllRows.mockResolvedValue([]);

            const stats = await service.getOwnerContactStats({ ownerUserId: VIEWER_ID });

            expect(stats).toBeNull();
            expect(getLifetimeContactTotal).not.toHaveBeenCalled();
        });
    });
});
