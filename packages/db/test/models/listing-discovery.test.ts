import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { buildListingDiscoveryQuery } from '../../src/models/listing/listing-discovery';
import { experiences } from '../../src/schemas/experience/experiences.dbschema';
import { venues } from '../../src/schemas/venue/venue.dbschema';

const dialect = new PgDialect();

describe.each([{ columns: venues }, { columns: experiences }])('listing discovery SQL', ({
    columns
}) => {
    it('uses intersection semantics, removes the source and filters non-public rows', () => {
        const query = {
            destinationId: 'destination',
            limit: 6,
            source: { id: 'source', type: 'TYPE' }
        };

        const { where, orderBy, limit } = buildListingDiscoveryQuery({ columns, query });

        expect(where && dialect.sqlToQuery(where)).toMatchObject({
            sql: expect.stringMatching(
                /"destination_id" = \$1 and .*"publication_status" = \$2 and .*"deleted_at" is null and .*"type" = \$3 and .*"id" <> \$4/
            ),
            params: ['destination', 'PUBLISHED', 'TYPE', 'source']
        });
        expect(dialect.sqlToQuery(orderBy[0]!.getSQL()).sql).toMatch(/"average_rating" desc$/);
        expect(limit).toBe(6);
    });

    it('ranks by public average and approved review count, without a threshold', () => {
        const query = { destinationId: 'destination', limit: 10 };

        const { where, orderBy, limit } = buildListingDiscoveryQuery({ columns, query });

        const filter = where && dialect.sqlToQuery(where);
        expect(filter?.params).toEqual(['destination', 'PUBLISHED']);
        expect(filter?.sql).not.toMatch(/average_rating|reviews_count/);
        expect(orderBy.map((entry) => dialect.sqlToQuery(entry.getSQL()).sql)).toEqual([
            expect.stringMatching(/"average_rating" desc$/),
            expect.stringMatching(/"reviews_count" desc$/),
            expect.stringMatching(/"id"$/)
        ]);
        expect(limit).toBe(10);
    });
});

describe('listing discovery destination match override (HOS-2640)', () => {
    it('replaces the destination_id equality with the supplied condition', () => {
        const query = { destinationId: 'destination', limit: 3 };

        const { where } = buildListingDiscoveryQuery({
            columns: experiences,
            query,
            destinationMatch: sql`EXISTS (SELECT 1 FROM r_experience_destination)`
        });

        const compiled = where && dialect.sqlToQuery(where);
        expect(compiled?.sql).toContain('EXISTS (SELECT 1 FROM r_experience_destination)');
        expect(compiled?.sql).not.toMatch(/"destination_id" = \$1/);
        expect(compiled?.params).toEqual(['PUBLISHED']);
    });
});
