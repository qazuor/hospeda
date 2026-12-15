import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { conversations } from '../src/schemas/conversation/conversations.dbschema.ts';

describe('conversation listing constraints', () => {
    it('keeps nullable references to the three listing tables and enforces exactly one', () => {
        const config = getTableConfig(conversations);
        const references = config.foreignKeys.map((fk) => ({
            columns: fk.reference().columns.map((column) => column.name),
            onDelete: fk.onDelete
        }));

        for (const column of [
            conversations.accommodationId,
            conversations.venueId,
            conversations.experienceId
        ]) {
            expect(column.notNull).toBe(false);
            expect(references).toContainEqual({ columns: [column.name], onDelete: 'restrict' });
        }
        const check = config.checks.find(
            (item) => item.name === 'conversations_exactly_one_listing'
        );
        expect(check && new PgDialect().sqlToQuery(check.value).sql).toMatch(
            /num_nonnulls\(.+"accommodation_id", .+"venue_id", .+"experience_id"\) = 1/
        );
    });
});
