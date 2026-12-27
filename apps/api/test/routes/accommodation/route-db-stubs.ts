/**
 * Database stubs for the public accommodation route tests.
 *
 * `createSimilarDbStub` serves `GET /api/v1/public/accommodations/:id/similar`.
 *
 * The route reads through `getDb()` directly (no service method fits its two-step
 * similarity query), so a test that wants to reach the response schema replaces the two
 * `@repo/db` members it uses. The `state` object is mutated by the test between requests.
 *
 * @module test/routes/accommodation/route-db-stubs
 */

/** What the stub answers, and what it saw. */
export interface SimilarDbState {
    /** The source listing row (`{ type, destinationId }`), or `null` for "not found". */
    source: { readonly type: string | null; readonly destinationId: string | null } | null;
    /** The rows `db.query.accommodations.findMany` returns. */
    rows: readonly Record<string, unknown>[];
    /** The arguments of the last `findMany` call. */
    lastFindManyArgs: Record<string, unknown> | null;
}

/**
 * Builds the `@repo/db` overrides for the similar-listings route.
 *
 * @param state - The mutable state the stub reads and records into.
 * @returns `getDb` and `accommodationMediaModel` replacements.
 */
export const createSimilarDbStub = (state: SimilarDbState) => ({
    getDb: () => ({
        select: () => ({
            from: () => ({
                where: () => ({ limit: async () => (state.source ? [state.source] : []) })
            })
        }),
        query: {
            accommodations: {
                findMany: async (args: Record<string, unknown>) => {
                    state.lastFindManyArgs = args;
                    return state.rows;
                }
            }
        }
    }),
    accommodationMediaModel: {
        findByAccommodations: async () => new Map<string, unknown[]>()
    },
    // HOS-55 U6.4: the similar query now asks for the unit match clause and the page's
    // summaries. Shape-only here: the real SQL is pinned by the db package's tests.
    buildUnitGroupMatchClause: () => ({ __unitGroupMatch: true }),
    findUnitSummariesForPage: async () => new Map()
});

/**
 * Builds `@repo/db` overrides whose `getDb()` answers every select chain with no rows.
 *
 * For routes that read related collections (owner, amenities, features, FAQs) straight
 * from the database after the service answered. The tables those reads name are stand-ins.
 *
 * @returns `getDb` and the table stand-ins.
 */
export const createEmptyReadDbStub = () => {
    // An empty array that also carries the chain methods: awaiting it yields no rows.
    const chain = (): unknown[] & Record<string, unknown> => {
        const node = [] as unknown as unknown[] & Record<string, unknown>;
        for (const method of ['from', 'innerJoin', 'leftJoin', 'where', 'limit', 'orderBy']) {
            node[method] = () => node;
        }
        return node;
    };
    /** A table stand-in: every column reads as its own name. */
    const table = (name: string) =>
        new Proxy({}, { get: (_target, column) => `${name}.${String(column)}` });
    return {
        getDb: () => ({ select: () => chain() }),
        users: table('users'),
        amenities: table('amenities'),
        features: table('features'),
        accommodationFaqs: table('accommodation_faqs'),
        rAccommodationAmenity: table('r_accommodation_amenity'),
        rAccommodationFeature: table('r_accommodation_feature')
    };
};
