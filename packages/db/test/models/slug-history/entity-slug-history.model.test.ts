/**
 * Unit tests for EntitySlugHistoryModel (HOS-3080).
 *
 * Covers the two operations the redirect feature relies on:
 *   - recordRetiredSlug: upserts on (entity_type, old_slug), moving the row to
 *     the newest owner, and writes through the caller's transaction.
 *   - findEntityIdByOldSlug: returns the owner id, or null when never retired.
 */

import { SlugRedirectEntityTypeEnum } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbUtils from '../../../src/client';
import { EntitySlugHistoryModel } from '../../../src/models/slug-history/entity-slug-history.model';
import { entitySlugHistory } from '../../../src/schemas/slug-history/entity_slug_history.dbschema';
import type { DrizzleClient } from '../../../src/types';

vi.mock('../../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn()
}));

const ENTITY_ID = '11111111-1111-4111-8111-111111111111';

/** Builds a fluent insert chain double and returns its spies. */
function buildInsertChain(returned: readonly unknown[]) {
    const returning = vi.fn().mockResolvedValue(returned);
    const onConflictDoUpdate = vi.fn().mockReturnValue({ returning });
    const values = vi.fn().mockReturnValue({ onConflictDoUpdate });
    const insert = vi.fn().mockReturnValue({ values });
    return { client: { insert }, insert, values, onConflictDoUpdate, returning };
}

/** Builds a fluent select chain double and returns its spies. */
function buildSelectChain(returned: readonly unknown[]) {
    const limit = vi.fn().mockResolvedValue(returned);
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    return { client: { select }, select, from, where, limit };
}

describe('EntitySlugHistoryModel', () => {
    let model: EntitySlugHistoryModel;
    let getDb: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        model = new EntitySlugHistoryModel();
        getDb = vi.spyOn(dbUtils, 'getDb') as ReturnType<typeof vi.fn>;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('recordRetiredSlug', () => {
        it('upserts on (entity_type, old_slug) and moves the row to the new owner', async () => {
            // Arrange
            const row = {
                id: 'row-1',
                entityType: SlugRedirectEntityTypeEnum.POST,
                entityId: ENTITY_ID,
                oldSlug: 'old-post',
                createdAt: new Date()
            };
            const chain = buildInsertChain([row]);
            getDb.mockReturnValue(chain.client);

            // Act
            const result = await model.recordRetiredSlug({
                entityType: SlugRedirectEntityTypeEnum.POST,
                entityId: ENTITY_ID,
                oldSlug: 'old-post'
            });

            // Assert
            expect(result).toEqual(row);
            expect(chain.insert).toHaveBeenCalledWith(entitySlugHistory);
            expect(chain.values).toHaveBeenCalledWith({
                entityType: SlugRedirectEntityTypeEnum.POST,
                entityId: ENTITY_ID,
                oldSlug: 'old-post'
            });
            const conflict = chain.onConflictDoUpdate.mock.calls[0]?.[0];
            expect(conflict.target).toEqual([
                entitySlugHistory.entityType,
                entitySlugHistory.oldSlug
            ]);
            expect(conflict.set.entityId).toBe(ENTITY_ID);
            expect(conflict.set.createdAt).toBeDefined();
        });

        it('writes through the caller transaction instead of the global client', async () => {
            // Arrange
            const chain = buildInsertChain([]);
            const tx = chain.client as unknown as DrizzleClient;

            // Act
            await model.recordRetiredSlug({
                entityType: SlugRedirectEntityTypeEnum.VENUE,
                entityId: ENTITY_ID,
                oldSlug: 'old-venue',
                tx
            });

            // Assert
            expect(chain.insert).toHaveBeenCalledTimes(1);
            expect(getDb).not.toHaveBeenCalled();
        });
    });

    describe('findEntityIdByOldSlug', () => {
        it('returns the owner id when the slug was retired', async () => {
            // Arrange
            const chain = buildSelectChain([{ entityId: ENTITY_ID }]);
            getDb.mockReturnValue(chain.client);

            // Act
            const result = await model.findEntityIdByOldSlug({
                entityType: SlugRedirectEntityTypeEnum.ACCOMMODATION,
                oldSlug: 'old-house'
            });

            // Assert
            expect(result).toBe(ENTITY_ID);
            expect(chain.from).toHaveBeenCalledWith(entitySlugHistory);
            expect(chain.limit).toHaveBeenCalledWith(1);
        });

        it('returns null when the slug was never retired', async () => {
            // Arrange
            const chain = buildSelectChain([]);
            getDb.mockReturnValue(chain.client);

            // Act
            const result = await model.findEntityIdByOldSlug({
                entityType: SlugRedirectEntityTypeEnum.EVENT,
                oldSlug: 'never-existed'
            });

            // Assert
            expect(result).toBeNull();
        });
    });
    describe('lockCurrentSlug', () => {
        it('reads the slug under FOR UPDATE through the given transaction', async () => {
            // Arrange
            const execute = vi.fn().mockResolvedValue({ rows: [{ slug: 'current' }] });
            const tx = { execute } as unknown as DrizzleClient;

            // Act
            const result = await model.lockCurrentSlug({
                table: entitySlugHistory,
                id: ENTITY_ID,
                tx
            });

            // Assert
            expect(result).toBe('current');
            expect(execute).toHaveBeenCalledTimes(1);
            const query = execute.mock.calls[0]?.[0] as {
                queryChunks: ReadonlyArray<{ value?: unknown }>;
            };
            const text = query.queryChunks
                .flatMap((chunk) => (Array.isArray(chunk.value) ? chunk.value : []))
                .join('');
            expect(text).toContain('FOR UPDATE');
            expect(query.queryChunks).toContain(ENTITY_ID);
        });

        it('returns null when the row does not exist', async () => {
            // Arrange
            const tx = {
                execute: vi.fn().mockResolvedValue({ rows: [] })
            } as unknown as DrizzleClient;

            // Act / Assert
            await expect(
                model.lockCurrentSlug({ table: entitySlugHistory, id: ENTITY_ID, tx })
            ).resolves.toBeNull();
        });
    });
});
