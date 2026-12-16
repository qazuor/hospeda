/**
 * HOS-1922: the accommodation listing's filter ledger.
 *
 * Every key of `AccommodationSearchInput` must be classified in
 * `ACCOMMODATION_SEARCH_FILTER_HANDLING`, and the classification must be TRUE:
 * a `builder` key changes the rendered WHERE, a `known-gap` key does not. This
 * is what stops a schema param from being accepted, parsed, mapped and then
 * silently ignored (HOS-1898 `isFeatured`, HOS-1922 `isAvailable`).
 */

import { AccommodationSearchSchema } from '@repo/schemas';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import {
    ACCOMMODATION_SEARCH_FILTER_HANDLING,
    buildAccommodationSearchConditions,
    buildAccommodationSearchWhere
} from '../../../src/models/accommodation/accommodation-search-filters';

const dialect = new PgDialect();

/** Renders the shared WHERE for `params` to its SQL text. */
function render(params: Parameters<typeof buildAccommodationSearchWhere>[0]['params']): string {
    const where = buildAccommodationSearchWhere({ params });
    if (!where) throw new Error('builder returned no WHERE');
    return dialect.sqlToQuery(where).sql;
}

const baseline = render({});
const entries = Object.entries(ACCOMMODATION_SEARCH_FILTER_HANDLING);

describe('accommodation search filter ledger (HOS-1922)', () => {
    it('classifies exactly the keys of the search schema', () => {
        // Arrange
        const schemaKeys = Object.keys(AccommodationSearchSchema.shape).sort();

        // Act
        const ledgerKeys = Object.keys(ACCOMMODATION_SEARCH_FILTER_HANDLING).sort();

        // Assert
        expect(ledgerKeys).toEqual(schemaKeys);
    });

    it('has at least one builder entry (the ledger is not vacuous)', () => {
        expect(entries.filter(([, h]) => h.kind === 'builder').length).toBeGreaterThan(10);
    });

    it.each(
        entries.filter(([, h]) => h.kind === 'builder')
    )('builder key %s narrows the WHERE', (_key, handling) => {
        // Arrange
        if (handling.kind !== 'builder') throw new Error('unreachable');

        // Act
        const sql = render(handling.sample);

        // Assert
        expect(sql).not.toBe(baseline);
    });

    it.each(
        entries.filter(([, h]) => h.kind === 'known-gap')
    )('known-gap key %s is really ignored (move it to builder once implemented)', (_key, handling) => {
        // Arrange
        if (handling.kind !== 'known-gap') throw new Error('unreachable');

        // Act
        const sql = render(handling.sample);

        // Assert
        expect(sql).toBe(baseline);
    });

    it.each(
        entries.filter(([, h]) => h.kind === 'elsewhere' || h.kind === 'known-gap')
    )('key %s documents why it is not in the builder', (_key, handling) => {
        if (handling.kind === 'builder') throw new Error('unreachable');
        expect(handling.reason.trim().length).toBeGreaterThan(10);
    });

    it('no longer knows the removed dead filters', () => {
        const keys = Object.keys(ACCOMMODATION_SEARCH_FILTER_HANDLING);
        expect(keys).not.toContain('isAvailable');
        expect(keys).not.toContain('city');
        expect(keys).not.toContain('country');
    });

    it('always keeps the soft-delete condition first', () => {
        const conditions = buildAccommodationSearchConditions({ params: {} });
        expect(conditions).toHaveLength(1);
        expect(dialect.sqlToQuery(conditions[0] as never).sql).toContain('"deleted_at" is null');
    });

    it('combines currency and inclusive creation bounds with other filters', () => {
        // Arrange
        const params = {
            currency: 'ARS' as const,
            createdAfter: new Date('2026-01-01T00:00:00.000Z'),
            createdBefore: new Date('2026-02-01T00:00:00.000Z'),
            type: 'HOTEL' as const
        };

        // Act
        const query = dialect.sqlToQuery(
            buildAccommodationSearchWhere({ params }) as NonNullable<
                ReturnType<typeof buildAccommodationSearchWhere>
            >
        );

        // Assert
        expect(query.sql).toContain('"price"->>\'currency\'');
        expect(query.sql).toContain('"created_at" >=');
        expect(query.sql).toContain('"created_at" <=');
        expect(query.sql).toContain('"type" =');
        expect(query.params).toEqual(
            expect.arrayContaining([
                'ARS',
                params.createdAfter.toISOString(),
                params.createdBefore.toISOString(),
                'HOTEL'
            ])
        );
    });

    it('HOS-2017: includeNoPrice=false requires a JSONB base price', () => {
        // Act
        const query = dialect.sqlToQuery(
            buildAccommodationSearchWhere({ params: { includeNoPrice: false } }) as NonNullable<
                ReturnType<typeof buildAccommodationSearchWhere>
            >
        );

        // Assert
        expect(query.sql).toContain('"price"->>\'price\') IS NOT NULL');
    });

    it('HOS-2017: includeNoReviews=false requires reviews_count > 0', () => {
        // Act
        const query = dialect.sqlToQuery(
            buildAccommodationSearchWhere({ params: { includeNoReviews: false } }) as NonNullable<
                ReturnType<typeof buildAccommodationSearchWhere>
            >
        );

        // Assert
        expect(query.sql).toContain('"reviews_count" >');
        expect(query.params).toContain(0);
    });

    it.each([
        ['includeNoPrice'],
        ['includeNoReviews']
    ] as const)('HOS-2017: %s absent or true leaves the WHERE untouched', (key) => {
        expect(render({ [key]: true })).toBe(baseline);
        expect(render({})).toBe(baseline);
    });

    it('HOS-2060: allowsPets reads the pets policy and nothing else', () => {
        // Act
        const query = dialect.sqlToQuery(
            buildAccommodationSearchWhere({ params: { allowsPets: true } }) as NonNullable<
                ReturnType<typeof buildAccommodationSearchWhere>
            >
        );

        // Assert
        expect(query.sql).toContain("\"policies\"->'pets'->>'admission'");
        expect(query.sql).not.toContain('r_accommodation_amenity');
        expect(query.params).toEqual(expect.arrayContaining(['yes', 'on_request']));
        expect(query.params).not.toContain('no');
        expect(query.params).not.toContain('pet_friendly');
    });

    it('HOS-2060: allowsPets false is a no-op', () => {
        expect(render({ allowsPets: false })).toBe(baseline);
    });
});

describe('occupancy availability ignores past days (HOS-3115)', () => {
    it('only matches blocked rows INSIDE the requested [checkIn, checkOut) range', () => {
        // Arrange: external-calendar syncs now also store past days.
        const where = buildAccommodationSearchWhere({
            params: {
                checkIn: new Date('2026-12-20T00:00:00Z'),
                checkOut: new Date('2026-12-23T00:00:00Z')
            }
        });
        if (!where) throw new Error('builder returned no WHERE');

        // Act
        const { sql, params } = dialect.sqlToQuery(where);

        // Assert: both bounds are present, so a row dated before checkIn
        // (any past day) can never block a future search.
        expect(sql).toContain('ao.date >= $');
        expect(sql).toContain('ao.date < $');
        expect(params).toEqual(expect.arrayContaining(['2026-12-20', '2026-12-23']));
    });
});
