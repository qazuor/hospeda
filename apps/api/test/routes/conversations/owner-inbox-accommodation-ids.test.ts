/**
 * @file owner-inbox-accommodation-ids.test.ts
 * @description HOS-2756: the owner's inbox scope. The badge (unread-count and
 * the pending-items source) and the inbox must scope by `ownerId` alone, so a
 * conversation about a soft-deleted accommodation still shows and still counts.
 */

import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({ where: undefined as unknown, rows: [] as { id: string }[] }));

// The api test setup replaces `@repo/db` globally, so a minimal real table
// (same column names as the schema) is declared here to render the real SQL.
vi.mock('@repo/db', async () => {
    const { pgTable, uuid } = await import('drizzle-orm/pg-core');
    const accommodations = pgTable('accommodations', {
        id: uuid('id').primaryKey(),
        ownerId: uuid('owner_id'),
        deletedAt: uuid('deleted_at')
    });
    return {
        accommodations,
        getDb: () => ({
            select: () => ({
                from: () => ({
                    where: async (condition: unknown) => {
                        captured.where = condition;
                        return captured.rows;
                    }
                })
            })
        })
    };
});

import { listOwnerInboxAccommodationIds } from '../../../src/routes/conversations/protected/owner/owner-inbox-accommodation-ids';

describe('listOwnerInboxAccommodationIds', () => {
    it('returns the ids of the owner accommodations', async () => {
        captured.rows = [{ id: 'a-1' }, { id: 'a-2' }];

        await expect(listOwnerInboxAccommodationIds('owner-1')).resolves.toEqual(['a-1', 'a-2']);
    });

    it('scopes by owner id ONLY: no deleted_at filter, so it matches the inbox', async () => {
        captured.rows = [];

        await listOwnerInboxAccommodationIds('owner-1');

        const { sql, params } = new PgDialect().sqlToQuery(
            captured.where as Parameters<PgDialect['sqlToQuery']>[0]
        );
        expect(sql).toContain('"owner_id"');
        expect(sql).not.toContain('deleted_at');
        expect(params).toEqual(['owner-1']);
    });
});
