/**
 * Guards for the experience catalog-membership WHERE clauses (HOS-2085, mirrors venue).
 *
 * ## What these assert, and what they cannot
 *
 * They compile each clause through the real `PgDialect` and inspect the SQL text
 * and bound parameters. That covers the three properties a wrong clause would
 * break silently:
 *
 * 1. **Intersection, not union.** `HAVING COUNT(DISTINCT ...) = N` with N equal
 *    to the number of ids requested. Drop the HAVING and the query answers "has
 *    ANY of these amenities", which for someone needing two things means
 *    being shown a place that satisfies exactly one of the two.
 * 2. **The ids are BOUND parameters, never interpolated.** They arrive from a
 *    query string.
 * 3. **The junction columns are raw identifiers, never aliased to the outer
 *    table.** A Drizzle column reference inside the subquery would compile to
 *    `"experiences"."feature_id"` and 500 at runtime.
 *
 * They do NOT execute the SQL — no database is involved here. That the clause
 * actually returns the right rows is the service/e2e layer's job.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import {
    buildExperienceAmenityIntersectionClause,
    buildExperienceCatalogConditions,
    buildExperienceDestinationCondition,
    buildExperienceFeatureIntersectionClause,
    buildExperiencePriceConditions
} from '../../../src/models/experience/experience-catalog-filters';

const dialect = new PgDialect();

const compile = (clause: Parameters<typeof dialect.sqlToQuery>[0]) => dialect.sqlToQuery(clause);

const GLUTEN_FREE_ID = '11111111-1111-4111-8111-111111111111';
const LACTOSE_FREE_ID = '22222222-2222-4222-8222-222222222222';

describe('buildExperienceFeatureIntersectionClause', () => {
    it('correlates the subquery against the experiences table', () => {
        const { sql } = compile(buildExperienceFeatureIntersectionClause([GLUTEN_FREE_ID]));

        expect(sql).toContain('"experiences"."id" IN (');
        expect(sql).toContain('FROM "r_experience_feature"');
    });

    it('reads the junction columns as raw identifiers, not outer-table aliases', () => {
        const { sql } = compile(buildExperienceFeatureIntersectionClause([GLUTEN_FREE_ID]));

        expect(sql).toContain('"r_experience_feature"."experience_id"');
        expect(sql).toContain('"r_experience_feature"."feature_id"');
        // The failure mode this exists for: Drizzle aliasing a column reference
        // inside the subquery against the OUTER query's table.
        expect(sql).not.toContain('"experiences"."feature_id"');
    });

    it('requires ALL requested features — HAVING COUNT equals the id count', () => {
        const { sql, params } = compile(
            buildExperienceFeatureIntersectionClause([GLUTEN_FREE_ID, LACTOSE_FREE_ID])
        );

        expect(sql).toContain('HAVING COUNT(DISTINCT "r_experience_feature"."feature_id") =');
        // The count is the LAST bound param, after the two ids.
        expect(params).toEqual([GLUTEN_FREE_ID, LACTOSE_FREE_ID, 2]);
    });

    it('binds the ids as parameters instead of interpolating them', () => {
        const { sql, params } = compile(buildExperienceFeatureIntersectionClause([GLUTEN_FREE_ID]));

        expect(sql).not.toContain(GLUTEN_FREE_ID);
        expect(params).toContain(GLUTEN_FREE_ID);
    });
});

describe('buildExperienceAmenityIntersectionClause', () => {
    it('targets the amenity junction with the same intersection semantics', () => {
        const { sql, params } = compile(
            buildExperienceAmenityIntersectionClause([GLUTEN_FREE_ID, LACTOSE_FREE_ID])
        );

        expect(sql).toContain('FROM "r_experience_amenity"');
        expect(sql).toContain('"r_experience_amenity"."amenity_id"');
        expect(sql).toContain('HAVING COUNT(DISTINCT "r_experience_amenity"."amenity_id") =');
        expect(params).toEqual([GLUTEN_FREE_ID, LACTOSE_FREE_ID, 2]);
    });
});

describe('buildExperienceCatalogConditions', () => {
    it('returns nothing when neither filter is present', () => {
        expect(buildExperienceCatalogConditions({})).toEqual([]);
    });

    it('treats an empty array as "no filter", not as "match nothing"', () => {
        // A stray `?features=` must not compile to `HAVING COUNT(...) = 0`, which
        // matches no row at all and would blank the listing.
        expect(buildExperienceCatalogConditions({ features: [], amenities: [] })).toEqual([]);
    });

    it('emits one condition per active filter', () => {
        expect(buildExperienceCatalogConditions({ features: [GLUTEN_FREE_ID] })).toHaveLength(1);
        expect(buildExperienceCatalogConditions({ amenities: [GLUTEN_FREE_ID] })).toHaveLength(1);
        expect(
            buildExperienceCatalogConditions({
                features: [GLUTEN_FREE_ID],
                amenities: [LACTOSE_FREE_ID]
            })
        ).toHaveLength(2);
    });

    it('puts the amenity condition before the feature condition', () => {
        const [first, second] = buildExperienceCatalogConditions({
            features: [GLUTEN_FREE_ID],
            amenities: [LACTOSE_FREE_ID]
        });

        expect(compile(first as never).sql).toContain('"r_experience_amenity"');
        expect(compile(second as never).sql).toContain('"r_experience_feature"');
    });
});

describe('buildExperiencePriceConditions (HOS-3052)', () => {
    it('returns no condition when nothing is set or includeNoPrice is true', () => {
        expect(buildExperiencePriceConditions({})).toEqual([]);
        expect(buildExperiencePriceConditions({ includeNoPrice: true })).toEqual([]);
    });

    it('compiles inclusive bounds on price_from with bound parameters', () => {
        const compiled = buildExperiencePriceConditions({ minPrice: 1000, maxPrice: 9000 }).map(
            (c) => compile(c)
        );
        const min = compiled.find((c) => c.sql.includes('>= $'));
        const max = compiled.find((c) => c.sql.includes('<= $'));

        expect(min?.params).toEqual([1000]);
        expect(max?.params).toEqual([9000]);
    });

    it('never lets an unpriced experience match a bound (on-request flag and legacy 0)', () => {
        const [priced] = buildExperiencePriceConditions({ maxPrice: 9000 });

        const { sql } = compile(priced as never);
        expect(sql).toContain('"is_price_on_request" = false');
        expect(sql).toContain('"price_from" > 0');
    });

    it('drops unpriced experiences on an explicit includeNoPrice=false, without bounds', () => {
        const conditions = buildExperiencePriceConditions({ includeNoPrice: false });

        expect(conditions).toHaveLength(1);
        expect(compile(conditions[0] as never).sql).toContain('"price_from" > 0');
    });

    it('keeps a zero lower bound (0 is a bound, not "unset")', () => {
        expect(buildExperiencePriceConditions({ minPrice: 0 }).length).toBeGreaterThan(0);
    });
});

describe('buildExperienceDestinationCondition (HOS-2640)', () => {
    const DESTINATION_ID = '33333333-3333-4333-8333-333333333333';

    it('matches through the join table so additional destinations count, not only experiences.destination_id', () => {
        const { sql, params } = compile(
            buildExperienceDestinationCondition({ destinationId: DESTINATION_ID })
        );

        expect(sql).toContain('EXISTS');
        expect(sql).toContain('FROM "r_experience_destination"');
        expect(sql).toContain('"r_experience_destination"."experience_id" = "experiences"."id"');
        expect(sql).toContain('"r_experience_destination"."destination_id" =');
        // Must NOT read the denormalized primary: that would hide additional destinations.
        expect(sql).not.toContain('"experiences"."destination_id"');
        expect(params).toEqual([DESTINATION_ID]);
    });
});
