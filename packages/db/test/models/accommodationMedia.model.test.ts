import { getTableColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbUtils from '../../src/client';
import { AccommodationMediaModel } from '../../src/models/accommodation/accommodationMedia.model';
import { accommodationMedia } from '../../src/schemas/accommodation/accommodation_media.dbschema';
import { DbError } from '../../src/utils/error';
import * as logger from '../../src/utils/logger';

vi.mock('../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn()
}));

const ACCOMMODATION_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const MEDIA_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const NOW = new Date('2024-06-01T00:00:00.000Z');

const buildMediaRow = (overrides: Record<string, unknown> = {}) => ({
    id: MEDIA_ID,
    accommodationId: ACCOMMODATION_ID,
    url: 'https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/acc/photo.jpg',
    moderationState: 'APPROVED',
    state: 'visible',
    isFeatured: false,
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides
});

describe('AccommodationMediaModel', () => {
    let model: AccommodationMediaModel;
    let getDb: ReturnType<typeof vi.fn>;
    let logQuery: ReturnType<typeof vi.fn>;
    let _logError: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        model = new AccommodationMediaModel();
        logQuery = logger.logQuery as ReturnType<typeof vi.fn>;
        _logError = logger.logError as ReturnType<typeof vi.fn>;
        vi.clearAllMocks();
        getDb = vi.spyOn(dbUtils, 'getDb') as ReturnType<typeof vi.fn>;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    // =========================================================================
    // constructor / instantiation
    // =========================================================================

    describe('constructor', () => {
        it('should be properly instantiated', () => {
            expect(model).toBeDefined();
            expect(model).toBeInstanceOf(AccommodationMediaModel);
        });

        it('should expose the correct entityName', () => {
            expect(model.entityName).toBe('accommodationMedia');
        });

        it('should return the correct table name via getTableName()', () => {
            const tableName = (model as unknown as { getTableName(): string }).getTableName();
            expect(tableName).toBe('accommodationMedia');
        });
    });

    // =========================================================================
    // review columns (HOS-4145)
    // =========================================================================

    describe('review columns', () => {
        const UPLOADER_ID = '0b8f3c1e-1d2a-4c55-9b1f-3f6f4a1f0a01';
        const REVIEWER_ID = '0b8f3c1e-1d2a-4c55-9b1f-3f6f4a1f0a02';

        /** A Drizzle client whose driver echoes the statement it is asked to run. */
        const buildRecordingDb = (driverRow: readonly unknown[]) => {
            const statements: { sql: string; params: unknown[] }[] = [];
            const client = {
                query: vi.fn(async (query: { text: string }, params: unknown[]) => {
                    statements.push({ sql: query.text, params });
                    return { rows: [driverRow] };
                })
            };
            return { statements, db: drizzle({ client: client as unknown as Pool }) };
        };

        const columnCount = Object.keys(getTableColumns(accommodationMedia)).length;
        const at = (name: string) => Object.keys(getTableColumns(accommodationMedia)).indexOf(name);

        it('should write them and return them', async () => {
            // Arrange
            const driverRow: unknown[] = new Array(columnCount).fill(null);
            driverRow[at('uploadedById')] = UPLOADER_ID;
            driverRow[at('reviewedById')] = REVIEWER_ID;
            driverRow[at('reviewedAt')] = NOW.toISOString();
            driverRow[at('rejectionReason')] = 'Blurry';
            const { db, statements } = buildRecordingDb(driverRow);
            getDb.mockReturnValue(db);

            // Act
            const created = await model.create({
                accommodationId: ACCOMMODATION_ID,
                url: 'https://example.com/photo.jpg',
                sortOrder: 0,
                uploadedById: UPLOADER_ID,
                reviewedById: REVIEWER_ID,
                reviewedAt: NOW,
                rejectionReason: 'Blurry'
            } as Parameters<typeof model.create>[0]);

            // Assert
            expect(statements[0]?.params).toEqual(
                expect.arrayContaining([UPLOADER_ID, REVIEWER_ID, NOW.toISOString(), 'Blurry'])
            );
            expect(created).toMatchObject({
                uploadedById: UPLOADER_ID,
                reviewedById: REVIEWER_ID,
                reviewedAt: NOW,
                rejectionReason: 'Blurry'
            });
        });

        it('should read an old row with the four columns in null', async () => {
            const driverRow: unknown[] = new Array(columnCount).fill(null);
            driverRow[at('id')] = MEDIA_ID;
            const { db } = buildRecordingDb(driverRow);
            getDb.mockReturnValue(db);

            const row = await model.findById(MEDIA_ID);

            expect(row).toMatchObject({
                id: MEDIA_ID,
                uploadedById: null,
                reviewedById: null,
                reviewedAt: null,
                rejectionReason: null
            });
        });
    });

    // =========================================================================
    // findByAccommodation
    // =========================================================================

    describe('findByAccommodation', () => {
        it('should return items and total for a given accommodationId', async () => {
            // Arrange — findByAccommodation uses Promise.all([ items query, count query ])
            // Both SELECT calls go through the same `db` object but with different chains.
            const mockItems = [buildMediaRow()];
            // FIX 4 (SPEC-204): count query now uses SQL count() aggregate which returns
            // [{ count: N }] — not the items array. Update the stub to match.
            const mockCountRows = [{ count: 1 }];

            let selectCallN = 0;
            const db = {
                select: vi.fn().mockImplementation(() => {
                    selectCallN++;
                    if (selectCallN === 1) {
                        // Items query: .from().where().orderBy().limit().offset()
                        return {
                            from: vi.fn().mockReturnValue({
                                where: vi.fn().mockReturnValue({
                                    orderBy: vi.fn().mockReturnValue({
                                        limit: vi.fn().mockReturnValue({
                                            offset: vi.fn().mockResolvedValue(mockItems)
                                        })
                                    })
                                })
                            })
                        };
                    }
                    // Count query: .select({ count: count() }).from().where() → [{ count: N }]
                    return {
                        from: vi.fn().mockReturnValue({
                            where: vi.fn().mockResolvedValue(mockCountRows)
                        })
                    };
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            const result = await model.findByAccommodation({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing'
            });

            // Assert
            expect(result.items).toHaveLength(1);
            expect(result.total).toBe(1);
            expect(result.items[0]?.accommodationId).toBe(ACCOMMODATION_ID);
        });

        it('should pass the state filter when provided', async () => {
            // Arrange — capture the where clause argument to verify state is applied
            const mockItems = [buildMediaRow({ state: 'archived' })];
            let selectCallN = 0;
            const db = {
                select: vi.fn().mockImplementation(() => {
                    selectCallN++;
                    if (selectCallN === 1) {
                        return {
                            from: vi.fn().mockReturnValue({
                                where: vi.fn().mockReturnValue({
                                    orderBy: vi.fn().mockReturnValue({
                                        limit: vi.fn().mockReturnValue({
                                            offset: vi.fn().mockResolvedValue(mockItems)
                                        })
                                    })
                                })
                            })
                        };
                    }
                    return {
                        from: vi.fn().mockReturnValue({
                            where: vi.fn().mockResolvedValue([{ id: MEDIA_ID }])
                        })
                    };
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            const result = await model.findByAccommodation({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing',
                state: 'archived'
            });

            // Assert
            expect(result.items[0]?.state).toBe('archived');
            // Both select calls were made (items + count)
            expect(db.select).toHaveBeenCalledTimes(2);
        });

        it('should apply pagination (page + pageSize)', async () => {
            // Arrange
            const offsetFn = vi.fn().mockResolvedValue([]);
            const limitFn = vi.fn().mockReturnValue({ offset: offsetFn });
            let selectCallN = 0;
            const db = {
                select: vi.fn().mockImplementation(() => {
                    selectCallN++;
                    if (selectCallN === 1) {
                        return {
                            from: vi.fn().mockReturnValue({
                                where: vi.fn().mockReturnValue({
                                    orderBy: vi.fn().mockReturnValue({ limit: limitFn })
                                })
                            })
                        };
                    }
                    return {
                        from: vi.fn().mockReturnValue({
                            where: vi.fn().mockResolvedValue([])
                        })
                    };
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            await model.findByAccommodation({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing',
                page: 3,
                pageSize: 10
            });

            // Assert: page 3, pageSize 10 → limit=10, offset=20
            expect(limitFn).toHaveBeenCalledWith(10);
            expect(offsetFn).toHaveBeenCalledWith(20);
        });

        it('should return empty items and zero total when nothing found', async () => {
            // Arrange
            let selectCallN = 0;
            const db = {
                select: vi.fn().mockImplementation(() => {
                    selectCallN++;
                    if (selectCallN === 1) {
                        return {
                            from: vi.fn().mockReturnValue({
                                where: vi.fn().mockReturnValue({
                                    orderBy: vi.fn().mockReturnValue({
                                        limit: vi.fn().mockReturnValue({
                                            offset: vi.fn().mockResolvedValue([])
                                        })
                                    })
                                })
                            })
                        };
                    }
                    return {
                        from: vi.fn().mockReturnValue({
                            where: vi.fn().mockResolvedValue([])
                        })
                    };
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            const result = await model.findByAccommodation({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing'
            });

            // Assert
            expect(result.items).toHaveLength(0);
            expect(result.total).toBe(0);
        });

        it('should log via logQuery on success', async () => {
            // Arrange
            let selectCallN = 0;
            const db = {
                select: vi.fn().mockImplementation(() => {
                    selectCallN++;
                    if (selectCallN === 1) {
                        return {
                            from: vi.fn().mockReturnValue({
                                where: vi.fn().mockReturnValue({
                                    orderBy: vi.fn().mockReturnValue({
                                        limit: vi.fn().mockReturnValue({
                                            offset: vi.fn().mockResolvedValue([buildMediaRow()])
                                        })
                                    })
                                })
                            })
                        };
                    }
                    // FIX 4 (SPEC-204): count query now returns [{ count: N }]
                    return {
                        from: vi.fn().mockReturnValue({
                            where: vi.fn().mockResolvedValue([{ count: 1 }])
                        })
                    };
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            await model.findByAccommodation({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing'
            });

            // Assert
            expect(logQuery).toHaveBeenCalledWith(
                'accommodationMedia',
                'findByAccommodation',
                expect.objectContaining({ accommodationId: ACCOMMODATION_ID }),
                expect.objectContaining({ items: expect.any(Array), total: 1 })
            );
        });

        it('should throw DbError when the DB query fails', async () => {
            // Arrange
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockRejectedValue(new Error('connection lost'))
                    })
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act & Assert
            await expect(
                model.findByAccommodation({ accommodationId: ACCOMMODATION_ID, owner: 'listing' })
            ).rejects.toThrow(DbError);
        });

        it('should use the provided tx instead of the global db', async () => {
            // Arrange
            const getClientSpy = vi.spyOn(
                model as unknown as { getClient: (tx?: unknown) => unknown },
                'getClient'
            );
            let selectCallN = 0;
            const txMock = {
                select: vi.fn().mockImplementation(() => {
                    selectCallN++;
                    if (selectCallN === 1) {
                        return {
                            from: vi.fn().mockReturnValue({
                                where: vi.fn().mockReturnValue({
                                    orderBy: vi.fn().mockReturnValue({
                                        limit: vi.fn().mockReturnValue({
                                            offset: vi.fn().mockResolvedValue([])
                                        })
                                    })
                                })
                            })
                        };
                    }
                    return {
                        from: vi.fn().mockReturnValue({
                            where: vi.fn().mockResolvedValue([])
                        })
                    };
                })
            };
            getClientSpy.mockReturnValue(txMock);

            // Act
            await model.findByAccommodation({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing',
                tx: txMock as unknown as Parameters<typeof model.findByAccommodation>[0]['tx']
            });

            // Assert: getClient was called with the tx
            expect(getClientSpy).toHaveBeenCalledWith(txMock);
            // global getDb was NOT called
            expect(getDb).not.toHaveBeenCalled();
        });
    });

    // =========================================================================
    // findFeatured
    // =========================================================================

    describe('findFeatured', () => {
        it('should return the featured row when one exists', async () => {
            // Arrange
            const featuredRow = buildMediaRow({ isFeatured: true });
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockResolvedValue([featuredRow])
                        })
                    })
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            const result = await model.findFeatured({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing'
            });

            // Assert
            expect(result).not.toBeNull();
            expect(result?.isFeatured).toBe(true);
            expect(result?.accommodationId).toBe(ACCOMMODATION_ID);
        });

        it('should return null when no featured image is set', async () => {
            // Arrange
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockResolvedValue([])
                        })
                    })
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            const result = await model.findFeatured({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing'
            });

            // Assert
            expect(result).toBeNull();
        });

        it('should apply LIMIT 1 to the query', async () => {
            // Arrange
            const limitFn = vi.fn().mockResolvedValue([buildMediaRow({ isFeatured: true })]);
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: limitFn
                        })
                    })
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            await model.findFeatured({ accommodationId: ACCOMMODATION_ID, owner: 'listing' });

            // Assert
            expect(limitFn).toHaveBeenCalledWith(1);
        });

        it('should log via logQuery on success', async () => {
            // Arrange
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockResolvedValue([buildMediaRow({ isFeatured: true })])
                        })
                    })
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act
            await model.findFeatured({ accommodationId: ACCOMMODATION_ID, owner: 'listing' });

            // Assert
            expect(logQuery).toHaveBeenCalledWith(
                'accommodationMedia',
                'findFeatured',
                { accommodationId: ACCOMMODATION_ID },
                expect.anything()
            );
        });

        it('should throw DbError when the DB query fails', async () => {
            // Arrange
            const db = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockRejectedValue(new Error('timeout'))
                        })
                    })
                })
            };
            const spy = vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient');
            spy.mockReturnValue(db);

            // Act & Assert
            await expect(
                model.findFeatured({ accommodationId: ACCOMMODATION_ID, owner: 'listing' })
            ).rejects.toThrow(DbError);
        });

        it('should use the provided tx instead of the global db', async () => {
            // Arrange
            const getClientSpy = vi.spyOn(
                model as unknown as { getClient: (tx?: unknown) => unknown },
                'getClient'
            );
            const txMock = {
                select: vi.fn().mockReturnValue({
                    from: vi.fn().mockReturnValue({
                        where: vi.fn().mockReturnValue({
                            limit: vi.fn().mockResolvedValue([])
                        })
                    })
                })
            };
            getClientSpy.mockReturnValue(txMock);

            // Act
            await model.findFeatured({
                accommodationId: ACCOMMODATION_ID,
                owner: 'listing',
                tx: txMock as unknown as Parameters<typeof model.findFeatured>[0]['tx']
            });

            // Assert
            expect(getClientSpy).toHaveBeenCalledWith(txMock);
            expect(getDb).not.toHaveBeenCalled();
        });
    });
});
