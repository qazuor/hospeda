/**
 * @file entity-view-stats-in-range.model.test.ts
 *
 * Unit tests for {@link EntityViewModel.getStatsForEntitiesInRange} (HOS-2371).
 * Mock db injected through `getClient`; the real aggregation is covered by
 * `test/integration/entity-view-stats-in-range.integration.test.ts`.
 */

import { EntityTypeEnum } from '@repo/schemas';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityViewModel } from '../../../src/models/entity-view/entity-view.model.ts';

vi.mock('../../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn(),
    dbLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() }
}));

const UUID_A = '550e8400-e29b-41d4-a716-446655440001';
const FROM = new Date('2026-11-10T03:00:00.000Z');
const TO_EXCLUSIVE = new Date('2026-11-12T03:00:00.000Z');

describe('EntityViewModel.getStatsForEntitiesInRange (HOS-2371)', () => {
    let model: EntityViewModel;
    let execute: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        model = new EntityViewModel();
        execute = vi.fn();
        vi.spyOn(model as unknown as { getClient: () => unknown }, 'getClient').mockReturnValue({
            execute
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns [] without querying when there are no entity ids', async () => {
        // Act
        const result = await model.getStatsForEntitiesInRange({
            entityType: EntityTypeEnum.ACCOMMODATION,
            entityIds: [],
            from: FROM,
            toExclusive: TO_EXCLUSIVE
        });

        // Assert
        expect(result).toEqual([]);
        expect(execute).not.toHaveBeenCalled();
    });

    it('issues ONE statement with an inclusive start, exclusive end and the 30-minute dedupe', async () => {
        // Arrange
        execute.mockResolvedValue([{ entityId: UUID_A, unique: '2', total: '3' }]);

        // Act
        const result = await model.getStatsForEntitiesInRange({
            entityType: EntityTypeEnum.ACCOMMODATION,
            entityIds: [UUID_A],
            from: FROM,
            toExclusive: TO_EXCLUSIVE
        });

        // Assert
        expect(execute).toHaveBeenCalledTimes(1);
        const { sql, params } = new PgDialect().sqlToQuery(execute.mock.calls[0]?.[0]);
        expect(sql).toContain('viewed_at >= $');
        expect(sql).toContain('viewed_at < $');
        expect(sql).toContain('/ 1800');
        expect(params).toContainEqual(FROM);
        expect(params).toContainEqual(TO_EXCLUSIVE);
        expect(result).toEqual([{ entityId: UUID_A, unique: 2, total: 3 }]);
    });

    it('reads the { rows } pg-driver shape', async () => {
        // Arrange
        execute.mockResolvedValue({ rows: [{ entityId: UUID_A, unique: 1, total: 1 }] });

        // Act
        const result = await model.getStatsForEntitiesInRange({
            entityType: EntityTypeEnum.ACCOMMODATION,
            entityIds: [UUID_A],
            from: FROM,
            toExclusive: TO_EXCLUSIVE
        });

        // Assert
        expect(result).toEqual([{ entityId: UUID_A, unique: 1, total: 1 }]);
    });

    it('wraps a driver failure in DbError', async () => {
        // Arrange
        execute.mockRejectedValue(new Error('boom'));

        // Act / Assert
        await expect(
            model.getStatsForEntitiesInRange({
                entityType: EntityTypeEnum.ACCOMMODATION,
                entityIds: [UUID_A],
                from: FROM,
                toExclusive: TO_EXCLUSIVE
            })
        ).rejects.toMatchObject({ name: 'DbError' });
    });
});
