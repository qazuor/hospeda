/**
 * @file entityView-trackable-types.service.test.ts
 *
 * HOS-1188 regressions: every type in `TRACKABLE_ENTITY_TYPES` (including VENUE,
 * EXPERIENCE and PARTNER) must survive the admin views methods of
 * {@link EntityViewService}. The service used to carry its own three-type copy
 * of the list and silently dropped the rest (summary, daily series) or rejected
 * them (batch, top).
 *
 * The EntityViewModel is mocked, so no database is needed.
 */

import { EntityViewModel } from '@repo/db';
import { EntityTypeEnum, PermissionEnum, RoleEnum, TRACKABLE_ENTITY_TYPES } from '@repo/schemas';
import { getLocalDayWindow } from '@repo/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityViewService } from '../../../src/services/entityView/entityView.service.js';
import { createActor } from '../../factories/actorFactory.js';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory.js';
import { asMock } from '../../utils/test-utils.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';

/** The three types the service used to know about; the rest are the regression subjects. */
const NEWLY_COVERED = [
    EntityTypeEnum.VENUE,
    EntityTypeEnum.EXPERIENCE,
    EntityTypeEnum.PARTNER
] as const;

function makeAnalyticsActor() {
    return createActor({
        id: 'admin-analytics-user',
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.ANALYTICS_VIEW]
    });
}

describe('EntityViewService admin methods keep every trackable type (HOS-1188)', () => {
    let service: EntityViewService;
    let modelMock: EntityViewModel;

    beforeEach(() => {
        vi.setSystemTime(new Date('2026-06-20T12:00:00Z'));
        modelMock = createTypedModelMock(EntityViewModel, [
            'insertView',
            'getStatsForEntities',
            'purgeOlderThan',
            'getAdminSummaryTotals',
            'getTopViewedEntities',
            'getDailySeries'
        ]);
        service = new EntityViewService({ logger: createLoggerMock() }, modelMock, undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    describe('getAdminSummary', () => {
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

    describe('getAdminDailySeries', () => {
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
            const totalOf = (type: string) =>
                rows.find((r) => r.date === day && r.entityType === type)?.total;
            expect(totalOf(EntityTypeEnum.VENUE)).toBe(7);
            expect(totalOf(EntityTypeEnum.EXPERIENCE)).toBe(5);
            expect(totalOf(EntityTypeEnum.PARTNER)).toBe(2);
            expect(rows).toHaveLength(30 * TRACKABLE_ENTITY_TYPES.length);
        });
    });

    describe('getAdminTopEntities', () => {
        it.each([
            ...TRACKABLE_ENTITY_TYPES
        ])('should accept entityType %s and reach the model', async (entityType) => {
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
            const arg = asMock(modelMock.getTopViewedEntities).mock.calls[0]?.[0] as {
                entityType: string;
            };
            expect(arg.entityType).toBe(entityType);
        });
    });

    describe('getAdminBatch', () => {
        it.each([
            ...NEWLY_COVERED
        ])('should accept entityType %s and pass it to the model', async (entityType) => {
            // Arrange
            asMock(modelMock.getStatsForEntities).mockResolvedValue([
                { entityId: UUID_1, unique: 2, total: 6 }
            ]);

            // Act
            const result = await service.getAdminBatch({
                actor: makeAnalyticsActor(),
                entityType,
                entityIds: [UUID_1, UUID_2],
                window: '30d'
            });

            // Assert
            expect(result.error).toBeUndefined();
            expect(asMock(modelMock.getStatsForEntities)).toHaveBeenCalledOnce();
            const arg = asMock(modelMock.getStatsForEntities).mock.calls[0]?.[0] as {
                entityType: string;
                entityIds: string[];
            };
            expect(arg.entityType).toBe(entityType);
            expect(arg.entityIds).toEqual(expect.arrayContaining([UUID_1, UUID_2]));
            expect(result.data?.find((r) => r.entityId === UUID_1)?.total).toBe(6);
            expect(result.data?.find((r) => r.entityId === UUID_2)?.total).toBe(0);
        });
    });
});
