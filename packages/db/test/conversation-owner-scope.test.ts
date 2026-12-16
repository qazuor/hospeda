import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { conversationOwnerScope } from '../src/models/conversation/conversation-listing.query';
import type { DrizzleClient } from '../src/types';

const db = drizzle({ client: { query: vi.fn() } }) as unknown as DrizzleClient;
const ownerId = '22222222-2222-4222-b222-222222222222';
const dialect = new PgDialect();

describe('owner conversation listing scope', () => {
    it.each([
        ['accommodation', 'accommodations'],
        ['venue', 'venues'],
        ['experience', 'experiences']
    ] as const)('keeps %s history separate from the unread badge and admin', (vertical, table) => {
        const history = dialect.sqlToQuery(
            conversationOwnerScope({
                db,
                ownerId,
                vertical,
                includeDeleted: true
            })
        );
        const badge = dialect.sqlToQuery(
            conversationOwnerScope({
                db,
                ownerId,
                vertical,
                excludePurged: true
            })
        );
        const admin = dialect.sqlToQuery(
            conversationOwnerScope({
                db,
                ownerId,
                vertical,
                includeDeleted: true
            })
        );

        expect(history.sql).toContain(
            `"conversations"."${vertical}_id" in (select "id" from "${table}"`
        );
        expect(history.sql).not.toMatch(/deleted_at|publication_status/);
        expect(history.params).toEqual([ownerId]);
        expect(badge.sql).toContain(`"${table}"."deleted_at" is null`);
        expect(badge.params).toEqual([ownerId, 'PURGED']);
        expect(badge.sql).toMatch(/"publication_status" <> \$\d/);
        expect(badge.sql).not.toMatch(/"publication_status" = /);
        expect(admin.sql).not.toMatch(/deleted_at|publication_status/);
    });
});
