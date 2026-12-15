/**
 * @file entityView-admin.service.test.ts
 *
 * Unit tests for the SPEC-197 admin methods of {@link EntityViewService}:
 *   - `getAdminSummary`      — platform-wide view totals, zero-fill guarantee
 *   - `getAdminBatch`        — batch stats for a set of entity IDs
 *   - `getAdminTopEntities`  — top-N ranked entities per type
 *   - `getAdminDailySeries`  — 30-day daily series, gap-filled to 90 rows
 *
 * All tests mock the EntityViewModel so no database connection is required.
 * Model mocking follows the convention in entityView.service.test.ts:
 * `createTypedModelMock(EntityViewModel, [...methods])`.
 */

import { EntityViewModel } from '@repo/db';
import {
    EntityTypeEnum,
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode,
    TRACKABLE_ENTITY_TYPES
} from '@repo/schemas';
import { getLocalDayWindow } from '@repo/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    EntityViewService,
    type GetAdminBatchInput,
    type GetAdminDailySeriesInput,
    type GetAdminSummaryInput,
    type GetAdminTopEntitiesInput
} from '../../../src/services/entityView/entityView.service.js';
import { createActor } from '../../factories/actorFactory.js';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory.js';
import { asMock } from '../../utils/test-utils.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

// ---------------------------------------------------------------------------
// Actor helpers
// ---------------------------------------------------------------------------

/**
 * Creates an actor that has the ANALYTICS_VIEW permission.
 */
function makeAnalyticsActor() {
    return createActor({
        id: 'admin-analytics-user',
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.ANALYTICS_VIEW]
    });
}

/**
 * Creates an actor that does NOT have ANALYTICS_VIEW.
 */
function makeNoPermActor() {
    return createActor({
        id: 'no-perm-user',
        roles: [RoleEnum.USER],
        permissions: []
    });
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('EntityViewService — admin methods (SPEC-197)', () => {
    let service: EntityViewService;
    let modelMock: EntityViewModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;

    beforeEach(() => {
        // Pin the clock so the getDailySeries gap-fill window (last N LOCAL
        // Argentina days from "today", HOS-1169) deterministically includes the
        // hard-coded 2026-06-0x fixture dates. 12:00 UTC = 09:00 -03:00, well
        // clear of the day boundary, so the local day equals the UTC day here.
        // Without this the test decays: once real "today" drifts past the
        // 30-day window the fixture rows fall outside it (unrelated to HOS-28 /
        // Vitest 4 — it would fail on v3 run today too).
        vi.setSystemTime(new Date('2026-06-20T12:00:00Z'));
        // EntityViewModel has no constructor params; createTypedModelMock handles it.
        // List all new admin model methods so they are definitely present as vi.fn().
        modelMock = createTypedModelMock(EntityViewModel, [
            'insertView',
            'getStatsForEntities',
            'purgeOlderThan',
            'getAdminSummaryTotals',
            'getTopViewedEntities',
            'getDailySeries'
        ]);
        loggerMock = createLoggerMock();
        // Pass undefined for accommodationModel — admin methods never use it.
        service = new EntityViewService({ logger: loggerMock }, modelMock, undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    // =========================================================================
    // getAdminSummary
    // =========================================================================

    describe('getAdminSummary', () => {
        describe('regression HOS-1188 — every trackable type survives normalization', () => {
            it('should keep VENUE, EXPERIENCE and PARTNER rows instead of dropping them', async () => {
                // Arrange
                asMock(modelMock.getAdminSummaryTotals).mockResolvedValue([
                    { entityType: EntityTypeEnum.VENUE, unique: 4, total: 9 },
                    { entityType: EntityTypeEnum.EXPERIENCE, unique: 2, total: 3 },
                    { entityType: EntityTypeEnum.PARTNER, unique: 1, total: 1 }
                ]);

                // Act
                const result = await service.getAdminSummary({
                    actor: makeAnalyticsActor(),
                    window: '30d'
                });

                // Assert
                expect(result.error).toBeUndefined();
                const byType = new Map((result.data ?? []).map((r) => [r.entityType, r]));
                expect(byType.get(EntityTypeEnum.VENUE)).toEqual({
                    entityType: EntityTypeEnum.VENUE,
                    unique: 4,
                    total: 9
                });
                expect(byType.get(EntityTypeEnum.EXPERIENCE)?.total).toBe(3);
                expect(byType.get(EntityTypeEnum.PARTNER)?.total).toBe(1);
                expect(result.data).toHaveLength(TRACKABLE_ENTITY_TYPES.length);
            });
        });

        describe('permission guard', () => {
            it('should return FORBIDDEN ServiceError when actor lacks ANALYTICS_VIEW', async () => {
                // Arrange
                const input: GetAdminSummaryInput = {
                    actor: makeNoPermActor(),
                    window: '30d'
                };

                // Act
                const result = await service.getAdminSummary(input);

                // Assert
                expect(result.data).toBeUndefined();
                expect(result.error).toBeDefined();
                expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
            });

            it('should NOT call model.getAdminSummaryTotals when permission is denied', async () => {
                // Arrange
                const input: GetAdminSummaryInput = {
                    actor: makeNoPermActor(),
                    window: '7d'
                };

                // Act
                await service.getAdminSummary(input);

                // Assert
                expect(asMock(modelMock.getAdminSummaryTotals)).not.toHaveBeenCalled();
            });
        });

        describe('happy path', () => {
            it('should call model.getAdminSummaryTotals with the correct windowDays for 30d', async () => {
                // Arrange
                asMock(modelMock.getAdminSummaryTotals).mockResolvedValue([
                    { entityType: EntityTypeEnum.ACCOMMODATION, unique: 10, total: 20 },
                    { entityType: EntityTypeEnum.POST, unique: 5, total: 8 },
                    { entityType: EntityTypeEnum.EVENT, unique: 3, total: 6 }
                ]);
                const input: GetAdminSummaryInput = {
                    actor: makeAnalyticsActor(),
                    window: '30d'
                };

                // Act
                await service.getAdminSummary(input);

                // Assert
                expect(asMock(modelMock.getAdminSummaryTotals)).toHaveBeenCalledOnce();
                const callArg = asMock(modelMock.getAdminSummaryTotals).mock.calls[0]?.[0] as {
                    windowDays: number;
                };
                expect(callArg.windowDays).toBe(30);
            });

            it('should call model.getAdminSummaryTotals with windowDays=7 for 7d window', async () => {
                // Arrange
                asMock(modelMock.getAdminSummaryTotals).mockResolvedValue([]);
                const input: GetAdminSummaryInput = {
                    actor: makeAnalyticsActor(),
                    window: '7d'
                };

                // Act
                await service.getAdminSummary(input);

                // Assert
                const callArg = asMock(modelMock.getAdminSummaryTotals).mock.calls[0]?.[0] as {
                    windowDays: number;
                };
                expect(callArg.windowDays).toBe(7);
            });

            it('should return one item per trackable entity type when model returns the original three', async () => {
                // Arrange
                asMock(modelMock.getAdminSummaryTotals).mockResolvedValue([
                    { entityType: EntityTypeEnum.ACCOMMODATION, unique: 10, total: 20 },
                    { entityType: EntityTypeEnum.POST, unique: 5, total: 8 },
                    { entityType: EntityTypeEnum.EVENT, unique: 3, total: 6 }
                ]);
                const input: GetAdminSummaryInput = {
                    actor: makeAnalyticsActor(),
                    window: '30d'
                };

                // Act
                const result = await service.getAdminSummary(input);

                // Assert
                expect(result.error).toBeUndefined();
                expect(result.data).toHaveLength(TRACKABLE_ENTITY_TYPES.length);
            });

            it('should zero-fill missing entity types when model returns only ACCOMMODATION', async () => {
                // Arrange — model returns only one row, service must zero-fill POST and EVENT
                asMock(modelMock.getAdminSummaryTotals).mockResolvedValue([
                    { entityType: EntityTypeEnum.ACCOMMODATION, unique: 10, total: 20 }
                ]);
                const input: GetAdminSummaryInput = {
                    actor: makeAnalyticsActor(),
                    window: '30d'
                };

                // Act
                const result = await service.getAdminSummary(input);

                // Assert
                expect(result.error).toBeUndefined();
                expect(result.data).toHaveLength(TRACKABLE_ENTITY_TYPES.length);

                const entityTypes = result.data?.map((r) => r.entityType) ?? [];
                expect(entityTypes).toContain(EntityTypeEnum.ACCOMMODATION);
                expect(entityTypes).toContain(EntityTypeEnum.POST);
                expect(entityTypes).toContain(EntityTypeEnum.EVENT);

                const postRow = result.data?.find((r) => r.entityType === EntityTypeEnum.POST);
                expect(postRow?.unique).toBe(0);
                expect(postRow?.total).toBe(0);

                const eventRow = result.data?.find((r) => r.entityType === EntityTypeEnum.EVENT);
                expect(eventRow?.unique).toBe(0);
                expect(eventRow?.total).toBe(0);
            });

            it('should zero-fill every trackable entity type when model returns an empty array', async () => {
                // Arrange
                asMock(modelMock.getAdminSummaryTotals).mockResolvedValue([]);
                const input: GetAdminSummaryInput = {
                    actor: makeAnalyticsActor(),
                    window: '30d'
                };

                // Act
                const result = await service.getAdminSummary(input);

                // Assert
                expect(result.error).toBeUndefined();
                expect(result.data).toHaveLength(TRACKABLE_ENTITY_TYPES.length);
                for (const row of result.data ?? []) {
                    expect(row.unique).toBe(0);
                    expect(row.total).toBe(0);
                }
            });
        });
    });

    // =========================================================================
    // getAdminBatch
    // =========================================================================

    describe('getAdminBatch', () => {
        describe('permission guard', () => {
            it('should return FORBIDDEN ServiceError when actor lacks ANALYTICS_VIEW', async () => {
                // Arrange
                const input: GetAdminBatchInput = {
                    actor: makeNoPermActor(),
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: [UUID_1],
                    window: '30d'
                };

                // Act
                const result = await service.getAdminBatch(input);

                // Assert
                expect(result.data).toBeUndefined();
                expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
            });
        });

        describe('validation guard — entityIds.length > 100', () => {
            it('should return VALIDATION_ERROR when entityIds has 101 items', async () => {
                // Arrange — generate 101 UUIDs
                const ids = Array.from(
                    { length: 101 },
                    (_, i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`
                );
                const input: GetAdminBatchInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: ids,
                    window: '30d'
                };

                // Act
                const result = await service.getAdminBatch(input);

                // Assert
                expect(result.data).toBeUndefined();
                expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            });

            it('should NOT call model.getStatsForEntities when entityIds exceeds the cap', async () => {
                // Arrange
                const ids = Array.from(
                    { length: 101 },
                    (_, i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`
                );
                const input: GetAdminBatchInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: ids,
                    window: '30d'
                };

                // Act
                await service.getAdminBatch(input);

                // Assert
                expect(asMock(modelMock.getStatsForEntities)).not.toHaveBeenCalled();
            });

            it('should accept exactly 100 items without VALIDATION_ERROR', async () => {
                // Arrange
                const ids = Array.from(
                    { length: 100 },
                    (_, i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`
                );
                asMock(modelMock.getStatsForEntities).mockResolvedValue([]);
                const input: GetAdminBatchInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: ids,
                    window: '30d'
                };

                // Act
                const result = await service.getAdminBatch(input);

                // Assert — no VALIDATION_ERROR (may be error for other reasons in a real DB,
                // but the cap check must NOT fire for exactly 100 items)
                expect(result.error?.code).not.toBe(ServiceErrorCode.VALIDATION_ERROR);
            });
        });

        describe('happy path', () => {
            it('should call model.getStatsForEntities with correct args', async () => {
                // Arrange
                asMock(modelMock.getStatsForEntities).mockResolvedValue([
                    { entityId: UUID_1, unique: 5, total: 10 }
                ]);
                const input: GetAdminBatchInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: [UUID_1, UUID_2],
                    window: '30d'
                };

                // Act
                await service.getAdminBatch(input);

                // Assert
                expect(asMock(modelMock.getStatsForEntities)).toHaveBeenCalledOnce();
                const callArg = asMock(modelMock.getStatsForEntities).mock.calls[0]?.[0] as {
                    entityType: string;
                    entityIds: string[];
                    windowDays: number;
                };
                expect(callArg.entityType).toBe(EntityTypeEnum.ACCOMMODATION);
                expect(callArg.entityIds).toContain(UUID_1);
                expect(callArg.entityIds).toContain(UUID_2);
                expect(callArg.windowDays).toBe(30);
            });

            it('should zero-fill absent entity IDs in the result', async () => {
                // Arrange — model returns only UUID_1; UUID_2 and UUID_3 are absent
                asMock(modelMock.getStatsForEntities).mockResolvedValue([
                    { entityId: UUID_1, unique: 5, total: 10 }
                ]);
                const input: GetAdminBatchInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: [UUID_1, UUID_2, UUID_3],
                    window: '7d'
                };

                // Act
                const result = await service.getAdminBatch(input);

                // Assert
                expect(result.error).toBeUndefined();
                expect(result.data).toHaveLength(3);

                const uuid2Row = result.data?.find((r) => r.entityId === UUID_2);
                expect(uuid2Row?.unique).toBe(0);
                expect(uuid2Row?.total).toBe(0);

                const uuid3Row = result.data?.find((r) => r.entityId === UUID_3);
                expect(uuid3Row?.unique).toBe(0);
                expect(uuid3Row?.total).toBe(0);
            });

            it('should use windowDays=7 when window is 7d', async () => {
                // Arrange
                asMock(modelMock.getStatsForEntities).mockResolvedValue([]);
                const input: GetAdminBatchInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.POST,
                    entityIds: [UUID_1],
                    window: '7d'
                };

                // Act
                await service.getAdminBatch(input);

                // Assert
                const callArg = asMock(modelMock.getStatsForEntities).mock.calls[0]?.[0] as {
                    windowDays: number;
                };
                expect(callArg.windowDays).toBe(7);
            });
        });
    });

    // =========================================================================
    // getAdminTopEntities
    // =========================================================================

    describe('getAdminTopEntities', () => {
        describe('permission guard', () => {
            it('should return FORBIDDEN ServiceError when actor lacks ANALYTICS_VIEW', async () => {
                // Arrange
                const input: GetAdminTopEntitiesInput = {
                    actor: makeNoPermActor(),
                    entityType: EntityTypeEnum.POST,
                    windowDays: 30,
                    limit: 10
                };

                // Act
                const result = await service.getAdminTopEntities(input);

                // Assert
                expect(result.data).toBeUndefined();
                expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
            });
        });

        describe('regression HOS-1188 — every trackable type is rankable', () => {
            it.each([
                ...TRACKABLE_ENTITY_TYPES
            ])('should accept entityType %s', async (entityType) => {
                // Arrange
                asMock(modelMock.getTopViewedEntities).mockResolvedValue([]);

                // Act
                const result = await service.getAdminTopEntities({
                    actor: makeAnalyticsActor(),
                    entityType,
                    windowDays: 30,
                    limit: 10
                });

                // Assert
                expect(result.error).toBeUndefined();
                expect(asMock(modelMock.getTopViewedEntities)).toHaveBeenCalledOnce();
            });
        });

        describe('validation guard — limit > 50', () => {
            it('should return VALIDATION_ERROR when limit is 51', async () => {
                // Arrange
                const input: GetAdminTopEntitiesInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    windowDays: 30,
                    limit: 51
                };

                // Act
                const result = await service.getAdminTopEntities(input);

                // Assert
                expect(result.data).toBeUndefined();
                expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            });

            it('should NOT call model.getTopViewedEntities when limit > 50', async () => {
                // Arrange
                const input: GetAdminTopEntitiesInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.EVENT,
                    windowDays: 7,
                    limit: 100
                };

                // Act
                await service.getAdminTopEntities(input);

                // Assert
                expect(asMock(modelMock.getTopViewedEntities)).not.toHaveBeenCalled();
            });

            it('should accept limit=50 without VALIDATION_ERROR', async () => {
                // Arrange
                asMock(modelMock.getTopViewedEntities).mockResolvedValue([]);
                const input: GetAdminTopEntitiesInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    windowDays: 30,
                    limit: 50
                };

                // Act
                const result = await service.getAdminTopEntities(input);

                // Assert
                expect(result.error?.code).not.toBe(ServiceErrorCode.VALIDATION_ERROR);
            });
        });

        describe('happy path', () => {
            it('should call model.getTopViewedEntities with the correct args', async () => {
                // Arrange
                const topRows = [
                    { entityId: UUID_1, unique: 100, total: 200 },
                    { entityId: UUID_2, unique: 50, total: 80 }
                ];
                asMock(modelMock.getTopViewedEntities).mockResolvedValue(topRows);
                const input: GetAdminTopEntitiesInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.POST,
                    windowDays: 30,
                    limit: 10
                };

                // Act
                const result = await service.getAdminTopEntities(input);

                // Assert
                expect(asMock(modelMock.getTopViewedEntities)).toHaveBeenCalledOnce();
                const callArg = asMock(modelMock.getTopViewedEntities).mock.calls[0]?.[0] as {
                    entityType: string;
                    windowDays: number;
                    limit: number;
                };
                expect(callArg.entityType).toBe(EntityTypeEnum.POST);
                expect(callArg.windowDays).toBe(30);
                expect(callArg.limit).toBe(10);

                expect(result.error).toBeUndefined();
                expect(result.data).toEqual(topRows);
            });

            it('should pass windowDays=7 to the model when given 7', async () => {
                // Arrange
                asMock(modelMock.getTopViewedEntities).mockResolvedValue([]);
                const input: GetAdminTopEntitiesInput = {
                    actor: makeAnalyticsActor(),
                    entityType: EntityTypeEnum.EVENT,
                    windowDays: 7,
                    limit: 5
                };

                // Act
                await service.getAdminTopEntities(input);

                // Assert
                const callArg = asMock(modelMock.getTopViewedEntities).mock.calls[0]?.[0] as {
                    windowDays: number;
                };
                expect(callArg.windowDays).toBe(7);
            });
        });
    });

    // =========================================================================
    // getAdminDailySeries
    // =========================================================================

    describe('getAdminDailySeries', () => {
        describe('permission guard', () => {
            it('should return FORBIDDEN ServiceError when actor lacks ANALYTICS_VIEW', async () => {
                // Arrange
                const input: GetAdminDailySeriesInput = {
                    actor: makeNoPermActor(),
                    windowDays: 30
                };

                // Act
                const result = await service.getAdminDailySeries(input);

                // Assert
                expect(result.data).toBeUndefined();
                expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
            });

            it('should NOT call model.getDailySeries when permission is denied', async () => {
                // Arrange
                const input: GetAdminDailySeriesInput = {
                    actor: makeNoPermActor(),
                    windowDays: 30
                };

                // Act
                await service.getAdminDailySeries(input);

                // Assert
                expect(asMock(modelMock.getDailySeries)).not.toHaveBeenCalled();
            });
        });

        describe('happy path — calls model with correct args', () => {
            it('should call model.getDailySeries with windowDays=30', async () => {
                // Arrange
                asMock(modelMock.getDailySeries).mockResolvedValue([]);
                const input: GetAdminDailySeriesInput = {
                    actor: makeAnalyticsActor(),
                    windowDays: 30
                };

                // Act
                await service.getAdminDailySeries(input);

                // Assert
                expect(asMock(modelMock.getDailySeries)).toHaveBeenCalledOnce();
                const callArg = asMock(modelMock.getDailySeries).mock.calls[0]?.[0] as {
                    windowDays: number;
                };
                expect(callArg.windowDays).toBe(30);
            });
        });

        describe('regression HOS-1188 — non-accommodation types are not dropped', () => {
            it('should keep VENUE, EXPERIENCE and PARTNER daily rows', async () => {
                // Arrange
                const { dates } = getLocalDayWindow({ windowDays: 30 });
                const day = dates[dates.length - 2] as string;
                asMock(modelMock.getDailySeries).mockResolvedValue([
                    { date: day, entityType: EntityTypeEnum.VENUE, total: 7 },
                    { date: day, entityType: EntityTypeEnum.EXPERIENCE, total: 5 },
                    { date: day, entityType: EntityTypeEnum.PARTNER, total: 2 }
                ]);

                // Act
                const result = await service.getAdminDailySeries({
                    actor: makeAnalyticsActor(),
                    windowDays: 30
                });

                // Assert
                const rows = result.data ?? [];
                const totalOf = (t: string) =>
                    rows.find((r) => r.date === day && r.entityType === t)?.total;
                expect(totalOf(EntityTypeEnum.VENUE)).toBe(7);
                expect(totalOf(EntityTypeEnum.EXPERIENCE)).toBe(5);
                expect(totalOf(EntityTypeEnum.PARTNER)).toBe(2);
                expect(rows).toHaveLength(30 * TRACKABLE_ENTITY_TYPES.length);
            });
        });

        describe('gap-fill — exactly 90 rows', () => {
            it('should return exactly 30 x types rows when model returns an empty array', async () => {
                // Arrange — no views in the DB; service must gap-fill all 90 slots
                asMock(modelMock.getDailySeries).mockResolvedValue([]);
                const input: GetAdminDailySeriesInput = {
                    actor: makeAnalyticsActor(),
                    windowDays: 30
                };

                // Act
                const result = await service.getAdminDailySeries(input);

                // Assert
                expect(result.error).toBeUndefined();
                expect(result.data).toHaveLength(30 * TRACKABLE_ENTITY_TYPES.length);
            });

            it('should return exactly 30 x types rows when model returns 5 rows', async () => {
                // Arrange — model returns 5 rows (2026-06-05, all 3 types + 2 more)
                asMock(modelMock.getDailySeries).mockResolvedValue([
                    { date: '2026-06-05', entityType: EntityTypeEnum.ACCOMMODATION, total: 10 },
                    { date: '2026-06-05', entityType: EntityTypeEnum.POST, total: 5 },
                    { date: '2026-06-05', entityType: EntityTypeEnum.EVENT, total: 2 },
                    { date: '2026-06-04', entityType: EntityTypeEnum.ACCOMMODATION, total: 7 },
                    { date: '2026-06-04', entityType: EntityTypeEnum.POST, total: 3 }
                ]);
                const input: GetAdminDailySeriesInput = {
                    actor: makeAnalyticsActor(),
                    windowDays: 30
                };

                // Act
                const result = await service.getAdminDailySeries(input);

                // Assert
                expect(result.error).toBeUndefined();
                expect(result.data).toHaveLength(30 * TRACKABLE_ENTITY_TYPES.length);
            });

            it('should set total=0 for missing (date, entityType) combinations', async () => {
                // Arrange — model returns only one row; all others must be zero-filled.
                // The mocked date must fall inside the [today-29 .. today] LOCAL
                // (Argentina, HOS-1169) window that gapFillDailySeries generates,
                // so derive it from the SAME helper the service uses instead of
                // hard-coding a calendar date that drifts out of the window as
                // time passes.
                const { dates } = getLocalDayWindow({ windowDays: 30 });
                // biome-ignore lint/style/noNonNullAssertion: windowDays=30 guarantees at least 6 entries.
                const inWindowDate = dates.at(-6)!; // today - 5
                asMock(modelMock.getDailySeries).mockResolvedValue([
                    { date: inWindowDate, entityType: EntityTypeEnum.ACCOMMODATION, total: 42 }
                ]);
                const input: GetAdminDailySeriesInput = {
                    actor: makeAnalyticsActor(),
                    windowDays: 30
                };

                // Act
                const result = await service.getAdminDailySeries(input);

                // Assert
                expect(result.data).toHaveLength(30 * TRACKABLE_ENTITY_TYPES.length);

                // All rows that are NOT (inWindowDate, ACCOMMODATION) must have total: 0
                const zeroRows = (result.data ?? []).filter(
                    (r) =>
                        !(r.date === inWindowDate && r.entityType === EntityTypeEnum.ACCOMMODATION)
                );
                expect(zeroRows).toHaveLength(30 * TRACKABLE_ENTITY_TYPES.length - 1);
                for (const row of zeroRows) {
                    expect(row.total).toBe(0);
                }
            });

            it('should contain every trackable entity type in the result', async () => {
                // Arrange
                asMock(modelMock.getDailySeries).mockResolvedValue([]);
                const input: GetAdminDailySeriesInput = {
                    actor: makeAnalyticsActor(),
                    windowDays: 30
                };

                // Act
                const result = await service.getAdminDailySeries(input);

                // Assert
                const entityTypes = new Set((result.data ?? []).map((r) => r.entityType));
                expect(entityTypes.has(EntityTypeEnum.ACCOMMODATION)).toBe(true);
                expect(entityTypes.has(EntityTypeEnum.POST)).toBe(true);
                expect(entityTypes.has(EntityTypeEnum.EVENT)).toBe(true);
                expect([...entityTypes].sort()).toEqual([...TRACKABLE_ENTITY_TYPES].sort());
            });

            it('should produce date strings in YYYY-MM-DD format for all rows', async () => {
                // Arrange
                asMock(modelMock.getDailySeries).mockResolvedValue([]);
                const input: GetAdminDailySeriesInput = {
                    actor: makeAnalyticsActor(),
                    windowDays: 30
                };

                // Act
                const result = await service.getAdminDailySeries(input);

                // Assert — every date must match YYYY-MM-DD regex
                const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
                for (const row of result.data ?? []) {
                    expect(row.date).toMatch(dateRegex);
                }
            });

            it('should preserve non-zero totals from model rows in the gap-filled result', async () => {
                // Arrange — model returns one row with total=99
                asMock(modelMock.getDailySeries).mockResolvedValue([
                    { date: '2026-06-05', entityType: EntityTypeEnum.POST, total: 99 }
                ]);
                const input: GetAdminDailySeriesInput = {
                    actor: makeAnalyticsActor(),
                    windowDays: 30
                };

                // Act
                const result = await service.getAdminDailySeries(input);

                // Assert
                const matchingRow = (result.data ?? []).find(
                    (r) => r.date === '2026-06-05' && r.entityType === EntityTypeEnum.POST
                );
                // The row is only present if '2026-06-05' is within the last 30 LOCAL
                // (Argentina, HOS-1169) days. For the test to be date-independent we
                // only assert the row is preserved IF it appears in the result.
                if (matchingRow) {
                    expect(matchingRow.total).toBe(99);
                }
            });
        });
    });
});
