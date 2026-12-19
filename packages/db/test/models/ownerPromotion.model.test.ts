import { LifecycleStatusEnum } from '@repo/schemas';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbUtils from '../../src/client';
import {
    accommodationTargetCondition,
    OwnerPromotionModel,
    ownerWideAccommodationCondition
} from '../../src/models/owner-promotion/ownerPromotion.model';
import { DbError } from '../../src/utils/error';
import * as logger from '../../src/utils/logger';

vi.mock('../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn()
}));

describe('OwnerPromotionModel', () => {
    let model: OwnerPromotionModel;
    let getDb: ReturnType<typeof vi.fn>;
    let logQuery: ReturnType<typeof vi.fn>;
    let _logError: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        model = new OwnerPromotionModel();
        logQuery = logger.logQuery as ReturnType<typeof vi.fn>;
        _logError = logger.logError as ReturnType<typeof vi.fn>;
        vi.clearAllMocks();
        getDb = vi.spyOn(dbUtils, 'getDb') as ReturnType<typeof vi.fn>;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('constructor', () => {
        it('should be properly instantiated', () => {
            expect(model).toBeDefined();
            expect(model).toBeInstanceOf(OwnerPromotionModel);
        });
    });

    describe('getTableName', () => {
        it('should return correct table name', () => {
            const tableName = (model as unknown as { getTableName(): string }).getTableName();
            expect(tableName).toBe('ownerPromotions');
        });
    });

    describe('findVenueIdsWithActivePromo (HOS-2271)', () => {
        it('returns a compact per-venue badge map from the single grouped query', async () => {
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            groupBy: vi.fn().mockResolvedValue([
                                {
                                    entityId: 'venue-plus',
                                    hasPlus: true,
                                    hasVip: false,
                                    windowWeekdays: [4, 5],
                                    windowStart: '18:00:00',
                                    windowEnd: '20:00:00'
                                },
                                {
                                    entityId: 'venue-vip',
                                    hasPlus: false,
                                    hasVip: true,
                                    windowWeekdays: null,
                                    windowStart: null,
                                    windowEnd: null
                                }
                            ])
                        })
                    })
                })
            };
            getDb.mockReturnValue(db);

            const badges = await model.findVenueIdsWithActivePromo({
                venueIds: ['venue-plus', 'venue-vip']
            });

            expect(badges.get('venue-plus')).toEqual({
                hasPromo: true,
                vipOnly: false,
                hasFreePromotion: true,
                hasVipPromotion: false,
                hasUnscheduled: false,
                windows: [{ weekdays: [4, 5], startTime: '18:00', endTime: '20:00' }]
            });
            expect(badges.get('venue-vip')).toEqual({
                hasPromo: true,
                vipOnly: true,
                hasFreePromotion: false,
                hasVipPromotion: true,
                hasUnscheduled: true,
                windows: []
            });
            expect(db.select).toHaveBeenCalledTimes(1);
        });

        it('avoids a database query when the page has no venue ids', async () => {
            await expect(model.findVenueIdsWithActivePromo({ venueIds: [] })).resolves.toEqual(
                new Map()
            );
            expect(getDb).not.toHaveBeenCalled();
        });
    });

    describe('findBySlug', () => {
        it('should return a promotion when found', async () => {
            const mockPromotion = { id: '1', slug: 'test-promo', name: 'Test Promo' };
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockResolvedValue([mockPromotion])
                        })
                    })
                })
            };
            getDb.mockReturnValue(db);

            const result = await model.findBySlug('test-promo');

            expect(result).toEqual(mockPromotion);
            expect(logQuery).toHaveBeenCalledWith(
                'ownerPromotions',
                'findBySlug',
                { slug: 'test-promo' },
                [mockPromotion]
            );
        });

        it('should return null when not found', async () => {
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockResolvedValue([])
                        })
                    })
                })
            };
            getDb.mockReturnValue(db);

            const result = await model.findBySlug('nonexistent');
            expect(result).toBeNull();
        });

        it('should throw DbError on database failure', async () => {
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockRejectedValue(new Error('db fail'))
                        })
                    })
                })
            };
            getDb.mockReturnValue(db);

            await expect(model.findBySlug('fail')).rejects.toThrow(DbError);
        });
    });

    describe('findWithRelations', () => {
        it('should return result with relations when relations requested', async () => {
            const mockResult = { id: '1', name: 'Promo', owner: { id: 'o1' } };
            const db = {
                query: {
                    ownerPromotions: {
                        findFirst: vi.fn().mockResolvedValue(mockResult)
                    }
                }
            };
            getDb.mockReturnValue(db);

            const result = await model.findWithRelations({ id: '1' }, { owner: true });

            expect(result).toEqual(mockResult);
            expect(db.query.ownerPromotions.findFirst).toHaveBeenCalled();
        });

        it('should fall back to findOne when no relations requested', async () => {
            const mockResult = { id: '1', name: 'Promo' };
            const mockFindOne = vi.spyOn(model, 'findOne').mockResolvedValue(mockResult as never);

            const result = await model.findWithRelations({ id: '1' }, {});

            expect(result).toEqual(mockResult);
            expect(mockFindOne).toHaveBeenCalledWith({ id: '1' }, undefined);

            mockFindOne.mockRestore();
        });

        it('should thread tx to findOne when no relations requested', async () => {
            const mockResult = { id: '1', name: 'Promo' };
            const mockTx = {} as never;
            const mockFindOne = vi.spyOn(model, 'findOne').mockResolvedValue(mockResult as never);

            await model.findWithRelations({ id: '1' }, {}, mockTx);

            expect(mockFindOne).toHaveBeenCalledWith({ id: '1' }, mockTx);

            mockFindOne.mockRestore();
        });

        it('should throw DbError on database failure', async () => {
            const db = {
                query: {
                    ownerPromotions: {
                        findFirst: vi.fn().mockRejectedValue(new Error('db fail'))
                    }
                }
            };
            getDb.mockReturnValue(db);

            await expect(model.findWithRelations({ id: '1' }, { owner: true })).rejects.toThrow(
                DbError
            );
        });
    });

    // ========================================================================
    // T-048: tx propagation — methods not yet covered
    // ========================================================================
    describe('tx propagation', () => {
        it('findBySlug() uses tx when provided', async () => {
            // Arrange
            const mockTx = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockResolvedValue([{ id: '1', slug: 'promo-slug' }])
                        })
                    })
                })
            } as any;
            const spy = vi.spyOn(model as any, 'getClient');
            spy.mockReturnValue(mockTx);

            // Act
            const result = await model.findBySlug('promo-slug', mockTx);

            // Assert
            expect(spy).toHaveBeenCalledWith(mockTx);
            expect(getDb).not.toHaveBeenCalled();
            expect(result).toEqual({ id: '1', slug: 'promo-slug' });

            spy.mockRestore();
        });

        it('findActiveByAccommodationId() uses tx when provided', async () => {
            // Arrange
            const mockTx = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockResolvedValue([])
                    })
                })
            } as any;
            const spy = vi.spyOn(model as any, 'getClient');
            spy.mockReturnValue(mockTx);

            // Act
            await model.findActiveByAccommodationId('acc-1', mockTx);

            // Assert
            expect(spy).toHaveBeenCalledWith(mockTx);
            expect(getDb).not.toHaveBeenCalled();

            spy.mockRestore();
        });

        it('findActiveByOwnerId() uses tx when provided', async () => {
            // Arrange
            const mockTx = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockResolvedValue([])
                    })
                })
            } as any;
            const spy = vi.spyOn(model as any, 'getClient');
            spy.mockReturnValue(mockTx);

            // Act
            await model.findActiveByOwnerId('owner-1', mockTx);

            // Assert
            expect(spy).toHaveBeenCalledWith(mockTx);
            expect(getDb).not.toHaveBeenCalled();

            spy.mockRestore();
        });
    });

    describe('findActiveByAccommodationId', () => {
        it('should return active promotions for accommodation', async () => {
            const mockResult = [
                {
                    id: '1',
                    entityType: 'accommodation',
                    entityId: 'a1',
                    lifecycleState: LifecycleStatusEnum.ACTIVE
                }
            ];
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockResolvedValue(mockResult)
                    })
                })
            };
            getDb.mockReturnValue(db);

            const result = await model.findActiveByAccommodationId('a1');

            expect(result.items).toEqual(mockResult);
            expect(result.total).toBe(1);
        });

        it('should throw DbError on database failure', async () => {
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockRejectedValue(new Error('db fail'))
                    })
                })
            };
            getDb.mockReturnValue(db);

            await expect(model.findActiveByAccommodationId('a1')).rejects.toThrow(DbError);
        });
    });

    describe('findActiveByOwnerId', () => {
        it('should return active promotions for owner', async () => {
            const mockResult = [
                { id: '1', ownerId: 'o1', lifecycleState: LifecycleStatusEnum.ACTIVE }
            ];
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockResolvedValue(mockResult)
                    })
                })
            };
            getDb.mockReturnValue(db);

            const result = await model.findActiveByOwnerId('o1');

            expect(result.items).toEqual(mockResult);
            expect(result.total).toBe(1);
        });

        it('should throw DbError on database failure', async () => {
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockRejectedValue(new Error('db fail'))
                    })
                })
            };
            getDb.mockReturnValue(db);

            await expect(model.findActiveByOwnerId('o1')).rejects.toThrow(DbError);
        });
    });

    describe('findByOwnerId', () => {
        it('should delegate to findAll with correct where clause', async () => {
            const mockFindAll = vi.spyOn(model, 'findAll').mockResolvedValue({
                items: [{ id: '1', ownerId: 'o1' } as never],
                total: 1
            });

            const result = await model.findByOwnerId('o1');

            expect(result.items).toHaveLength(1);
            expect(result.total).toBe(1);
            expect(mockFindAll).toHaveBeenCalledWith(
                { ownerId: 'o1', deletedAt: null },
                undefined,
                undefined,
                undefined
            );

            mockFindAll.mockRestore();
        });

        it('should thread tx to findAll as 4th positional argument', async () => {
            const mockTx = {} as never;
            const mockFindAll = vi.spyOn(model, 'findAll').mockResolvedValue({
                items: [],
                total: 0
            });

            await model.findByOwnerId('o1', mockTx);

            expect(mockFindAll).toHaveBeenCalledWith(
                { ownerId: 'o1', deletedAt: null },
                undefined,
                undefined,
                mockTx
            );

            mockFindAll.mockRestore();
        });

        it('should throw DbError on database failure', async () => {
            vi.spyOn(model, 'findAll').mockRejectedValue(new Error('db fail'));

            await expect(model.findByOwnerId('o1')).rejects.toThrow(DbError);
        });
    });

    describe('target SQL conditions (HOS-2361 contract)', () => {
        const dialect = new PgDialect();
        const render = (condition: ReturnType<typeof accommodationTargetCondition>) =>
            dialect.sqlToQuery(condition).sql;

        it('accommodationTargetCondition filters entity_type and compares entity_id only', () => {
            const rendered = render(accommodationTargetCondition('acc-1'));
            expect(rendered).toMatch(/"owner_promotions"\."entity_type" = 'accommodation'/i);
            expect(rendered).toMatch(/"owner_promotions"\."entity_id" = \$\d+/i);
            expect(rendered).not.toMatch(/accommodation_id/i);
        });

        it('ownerWideAccommodationCondition requires entity_type accommodation and entity_id null', () => {
            const rendered = render(ownerWideAccommodationCondition('owner-1'));
            expect(rendered).toMatch(/"owner_promotions"\."entity_type" = 'accommodation'/i);
            expect(rendered).toMatch(/"owner_promotions"\."entity_id" is null/i);
            expect(rendered).toMatch(/"owner_promotions"\."owner_id" = \$\d+/i);
            expect(rendered).not.toMatch(/accommodation_id/i);
        });

        it('a venue promotion with a null entity can never satisfy the owner-wide condition', () => {
            const rendered = render(ownerWideAccommodationCondition('owner-1'));
            expect(rendered).toContain('"owner_promotions"."entity_type" = \'accommodation\'');
        });
    });
});
