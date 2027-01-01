/**
 * Mock factory for the @repo/db module.
 *
 * Returns a Vitest-compatible mock object that replaces the real database
 * client and model classes during unit tests.  Import this from within a
 * `vi.mock('@repo/db', () => createDbMock())` factory.
 *
 * @module test/helpers/mocks/db-mock
 */

import { vi } from 'vitest';

/** Shared billing schema column-name stubs. */
export const billingAddonPurchasesCols = {
    id: 'id',
    customerId: 'customer_id',
    subscriptionId: 'subscription_id',
    addonSlug: 'addon_slug',
    status: 'status',
    purchasedAt: 'purchased_at',
    expiresAt: 'expires_at',
    canceledAt: 'canceled_at',
    paymentId: 'payment_id',
    limitAdjustments: 'limit_adjustments',
    entitlementAdjustments: 'entitlement_adjustments',
    promoCodeId: 'promo_code_id',
    metadata: 'metadata',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at'
} as const;

/** Shared billing notification log column-name stubs. */
export const notificationLogsCols = {
    id: 'id',
    eventType: 'event_type',
    channel: 'channel',
    status: 'status',
    metadata: 'metadata',
    createdAt: 'created_at'
} as const;

/**
 * Creates the full mock object for `@repo/db`.
 *
 * Call this inside a `vi.mock` factory function:
 * ```ts
 * vi.mock('@repo/db', () => createDbMock());
 * ```
 */
/**
 * Generic no-op model stub (SPEC-169 harness fix). Used for every @repo/db model that a
 * route's service instantiates at module scope but that does not need bespoke behavior in
 * route-level tests. Having all models present lets `initApp()` build the full app so route
 * tests can collect; tests that need real data mock the specific model/service themselves.
 */
class GenericMockModel {
    async findById(_id: string) {
        return null;
    }
    /**
     * HOS-321: catalog validation batches through `findByIds`. Without this the
     * junction sync throws `TypeError: findByIds is not a function` (a 500)
     * instead of the clean VALIDATION_ERROR 400 the route contract promises.
     */
    async findByIds(_ids: readonly string[]) {
        return [];
    }
    async findOne(_filters: unknown) {
        return null;
    }
    async findAll(_filters?: unknown) {
        return { items: [], total: 0 };
    }
    async findAllRows(_input: unknown) {
        return [];
    }
    async findAllWithRelations(_relations: unknown, _where?: unknown) {
        return { items: [], total: 0 };
    }
    async create(_data: unknown) {
        return { id: 'generic_mock_id', createdAt: new Date() };
    }
    async update(_id: string, _data: unknown) {
        return { id: _id, updatedAt: new Date() };
    }
    async softDelete(_id: string) {
        return { id: _id, deletedAt: new Date() };
    }
    async restore(_id: string) {
        return { id: _id, deletedAt: null };
    }
    async hardDelete(_id: string) {
        return { id: _id };
    }
    async delete(_id: string) {
        return { id: _id, deletedAt: new Date() };
    }
    async count(_filters?: unknown) {
        return 0;
    }
    /** HOS-2271: batch lookup for public venue promotion badges. */
    async findVenueIdsWithActivePromo(_args: { readonly venueIds: readonly string[] }) {
        return new Map();
    }
    /** HOS-2705: batch lookup for public experience promotion badges. */
    async findExperienceIdsWithActivePromo(_args: { readonly experienceIds: readonly string[] }) {
        return new Map();
    }
    getTable() {
        return {};
    }
    getTableName() {
        return 'generic_mock_table';
    }
}

/**
 * Column map for the `venues` table (SPEC-239), keyed by the camelCase Drizzle
 * property names → snake_case DB column names. Mirrors the `@repo/db/schemas` mock shape.
 *
 * `BaseCrudRead.adminList` validates the requested (or default) sort field against the
 * model's `getTable()` via `hasOwnProperty`, and checks `'deletedAt' in table` to decide
 * the soft-delete filter. A bare `{}` (as GenericMockModel returns) makes EVERY sort field —
 * including the `createdAt` default — fail with VALIDATION_ERROR (400). Returning the real
 * column set lets the admin list / options routes exercise the full handler path against the
 * mocked DB, so route-level tests assert true gate + routing behaviour instead of a spurious
 * 400 from the sort guard.
 */
const VENUE_TABLE_COLUMNS = {
    id: 'id',
    slug: 'slug',
    name: 'name',
    summary: 'summary',
    description: 'description',
    richDescription: 'rich_description',
    type: 'type',
    priceRange: 'price_range',
    menuUrl: 'menu_url',
    ownerId: 'owner_id',
    destinationId: 'destination_id',
    publicationStatus: 'publication_status',
    reviewsCount: 'reviews_count',
    averageRating: 'average_rating',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    createdById: 'created_by_id',
    updatedById: 'updated_by_id',
    deletedAt: 'deleted_at',
    deletedById: 'deleted_by_id'
} as const;

/**
 * Venue model stub that exposes the real column set via `getTable()` so the
 * (real) VenueService admin list/options/sort validation runs faithfully against
 * the mocked DB. All data methods stay no-op (inherited from GenericMockModel).
 */
class VenueMockModel extends GenericMockModel {
    override getTable() {
        return VENUE_TABLE_COLUMNS;
    }
    override getTableName() {
        return 'venues';
    }
}

/**
 * Column map for the `experiences` table (SPEC-240), mirroring VENUE_TABLE_COLUMNS
 * with experience-specific additions. Needed so ExperienceService admin list/sort
 * validation runs faithfully against the mocked DB.
 */
const EXPERIENCE_TABLE_COLUMNS = {
    id: 'id',
    slug: 'slug',
    name: 'name',
    summary: 'summary',
    description: 'description',
    richDescription: 'rich_description',
    type: 'type',
    priceFrom: 'price_from',
    priceUnit: 'price_unit',
    isPriceOnRequest: 'is_price_on_request',
    ownerId: 'owner_id',
    destinationId: 'destination_id',
    publicationStatus: 'publication_status',
    reviewsCount: 'reviews_count',
    averageRating: 'average_rating',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    createdById: 'created_by_id',
    updatedById: 'updated_by_id',
    deletedAt: 'deleted_at',
    deletedById: 'deleted_by_id'
} as const;

/**
 * Experience model stub (SPEC-240). Mirrors VenueMockModel so that
 * ExperienceService admin list/options/sort validation runs faithfully against
 * the mocked DB. Registered in createDbMock() as `experienceModel`.
 */
class ExperienceMockModel extends GenericMockModel {
    override getTable() {
        return EXPERIENCE_TABLE_COLUMNS;
    }
    override getTableName() {
        return 'experiences';
    }
}

/**
 * HOS-1985 — content-moderation and experience-review table stubs.
 *
 * `adminList` validates the sort field against `getTable()` with `hasOwnProperty`, so
 * a bare `{}` turns the default `createdAt` sort into a 400. These column maps let the
 * REAL services run through `adminList` in route tests (see
 * `admin-list-search-schema-routes.test.ts`) — which is the only way a missing
 * `adminSearchSchema` (a 500 `CONFIGURATION_ERROR`) can show up there.
 */
const AUDIT_COLUMNS = {
    id: 'id',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    createdById: 'created_by_id',
    updatedById: 'updated_by_id'
} as const;

class ContentModerationTermMockModel extends GenericMockModel {
    override getTable() {
        return {
            ...AUDIT_COLUMNS,
            term: 'term',
            kind: 'kind',
            category: 'category',
            enabled: 'enabled'
        };
    }
    override getTableName() {
        return 'contentModerationTerms';
    }
}

class ContentModerationThresholdMockModel extends GenericMockModel {
    override getTable() {
        return { ...AUDIT_COLUMNS, context: 'context' };
    }
    override getTableName() {
        return 'contentModerationThresholds';
    }
}

class ExperienceReviewMockModel extends GenericMockModel {
    override getTable() {
        return {
            ...AUDIT_COLUMNS,
            experienceId: 'experience_id',
            userId: 'user_id',
            title: 'title',
            content: 'content',
            averageRating: 'average_rating',
            overallRating: 'overall_rating',
            lifecycleState: 'lifecycle_state',
            moderationState: 'moderation_state'
        };
    }
    override getTableName() {
        return 'experienceReviews';
    }
}

/**
 * HOS-981 — `qr_codes` table stub.
 *
 * Shape-only, in the style of the `accommodations` stub further down: a map from
 * the property name production code uses to the physical column name, which is
 * everything `Object.hasOwn(table, col)` and `safeIlike(table[col], term)` need.
 *
 * Declared at module scope rather than inline because three exports have to
 * agree on the SAME object: `qrCodes` itself (imported at module scope by
 * `QrCodeService._buildSearchConditions`), `MockQrCodeModel.getTable()` — which
 * `adminList` calls to validate the sort field, and which throws
 * "Cannot convert undefined or null to object" when it answers `undefined` —
 * and `buildSearchCondition`.
 */
const qrCodesTableStub = {
    id: 'id',
    slug: 'slug',
    targetUrl: 'target_url',
    label: 'label',
    description: 'description',
    source: 'source',
    entityType: 'entity_type',
    entityId: 'entity_id',
    purpose: 'purpose',
    renderOptions: 'render_options',
    isActive: 'is_active',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    createdById: 'created_by_id',
    updatedById: 'updated_by_id',
    deletedAt: 'deleted_at',
    deletedById: 'deleted_by_id'
};

/** HOS-981 — `qr_code_scans` table stub. Append-only: three columns, no audit. */
const qrCodeScansTableStub = {
    id: 'id',
    qrCodeId: 'qr_code_id',
    scannedAt: 'scanned_at'
};

/** HOS-2679 — `qr_code_tags` table stub, same shape-only style as `qrCodes`. */
const qrCodeTagsTableStub = {
    id: 'id',
    name: 'name',
    slug: 'slug',
    color: 'color',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    createdById: 'created_by_id',
    updatedById: 'updated_by_id',
    deletedAt: 'deleted_at',
    deletedById: 'deleted_by_id'
};

/** HOS-2679 — `r_qr_code_qr_code_tag` join stub. */
const rQrCodeQrCodeTagTableStub = {
    qrCodeId: 'qr_code_id',
    qrCodeTagId: 'qr_code_tag_id'
};

export function createDbMock() {
    return {
        // HOS-2186: owner scope across the three inquiry verticals. Owns nothing
        // by default; a test that needs listings overrides it per call.
        listOwnedConversationListingIds: vi.fn(async () => [] as string[]),
        readConversationListingNames: vi.fn(async () => new Map()),
        // Resolves the conversation's listing through the model the route hands
        // in (its module-level `AccommodationModel`, which tests spy on), so a
        // route that switched from `accommodationModel.findById` keeps its stubs.
        readConversationListing: vi.fn(
            async (
                fields: {
                    readonly accommodationId?: string | null;
                    readonly venueId?: string | null;
                    readonly experienceId?: string | null;
                },
                _tx?: unknown,
                model?: { findById(id: string): Promise<unknown> }
            ) => {
                const id = fields.accommodationId ?? fields.venueId ?? fields.experienceId;
                return id && model ? model.findById(id) : null;
            }
        ),
        // Database client
        getDb: vi.fn(() => ({
            /**
             * Makes the builder itself awaitable, resolving to an empty result
             * set (HOS-1072).
             *
             * Without it, awaiting a chain that does not end in `limit()` —
             * `select().from().innerJoin().where().orderBy()`, which is what a
             * catalog join looks like — handed the caller the BUILDER OBJECT.
             * The next line is invariably `rows.map(...)`, so the route threw
             * "rows.map is not a function" and the failure read as a broken
             * route rather than an unstubbed query. Chaining is unaffected:
             * every step still returns `this`, and `limit()` stays terminal.
             */
            // biome-ignore lint/suspicious/noThenProperty: a query builder that can be awaited is exactly what this stub must imitate.
            then: (
                onFulfilled?: ((value: unknown[]) => unknown) | null,
                onRejected?: ((reason: unknown) => unknown) | null
            ) => Promise.resolve([]).then(onFulfilled, onRejected),
            select: vi.fn().mockReturnThis(),
            from: vi.fn().mockReturnThis(),
            innerJoin: vi.fn().mockReturnThis(),
            leftJoin: vi.fn().mockReturnThis(),
            where: vi.fn().mockReturnThis(),
            // Resolves to an empty result set, not to the chain itself. `limit()`
            // is terminal in this codebase and callers destructure it
            // (`const [row] = await ...limit(1)`); returning the builder made
            // that throw "is not iterable" before any assertion could run, which
            // reads as a broken suite rather than an unstubbed query. The
            // `withTransaction` stub below already resolved `[]` here — this is
            // the same fix, applied to the half that was missing it.
            limit: vi.fn().mockResolvedValue([]),
            orderBy: vi.fn().mockReturnThis(),
            execute: vi.fn().mockResolvedValue([]),
            insert: vi.fn().mockReturnThis(),
            values: vi.fn().mockReturnThis(),
            returning: vi.fn().mockResolvedValue([]),
            update: vi.fn().mockReturnThis(),
            set: vi.fn().mockReturnThis(),
            delete: vi.fn().mockReturnThis(),
            query: {},
            transaction: vi.fn()
        })),
        initializeDb: vi.fn(),

        // safeIlike() escapes LIKE metacharacters; production code must never use
        // drizzle's raw ilike(). Shape-only stub: enough for a WHERE builder to
        // hold, and inspectable by tests that assert on the emitted condition.
        safeIlike: vi.fn((col: unknown, term: string) => ({
            type: 'safeIlike',
            col,
            term
        })),

        /**
         * Free-text search-condition builder used by `BaseCrudService.adminList`
         * and `search` (HOS-981).
         *
         * Shape-only, but it reproduces the ONE behaviour a caller can be wrong
         * about: a column the table does not carry is dropped SILENTLY, and an
         * empty result becomes `undefined` rather than an always-true clause. A
         * service that names a column it does not have therefore attaches NO
         * filter and answers `?search=anything` with the whole table — a bug
         * that looks like a search matching everything rather than one that ran
         * nothing, so a stub that always returned a condition would hide exactly
         * the failure worth catching.
         *
         * Absent until now, which meant the import resolved to `undefined` and
         * any admin list carrying a `search` term died with "is not a function".
         */
        buildSearchCondition: vi.fn((term: string, columns: readonly string[], table: unknown) => {
            if (!term || term.trim().length === 0) return undefined;
            if (typeof table !== 'object' || table === null) return undefined;

            const tableRecord = table as Record<string, unknown>;
            const conditions = columns
                .filter((col) => Object.hasOwn(tableRecord, col))
                .map((col) => ({ type: 'safeIlike', col: tableRecord[col], term: term.trim() }));

            if (conditions.length === 0) return undefined;
            if (conditions.length === 1) return conditions[0];
            return { type: 'or', conditions };
        }),

        /**
         * HOS-981 — `qr_codes` / `qr_code_scans` table stubs. `qrCodes` is
         * imported at module scope by `QrCodeService`, so its absence is not a
         * QR-only problem: it surfaces wherever the app is booted.
         */
        qrCodes: qrCodesTableStub,
        qrCodeScans: qrCodeScansTableStub,
        /** HOS-2679 — tag catalog and join stubs. */
        qrCodeTags: qrCodeTagsTableStub,
        rQrCodeQrCodeTag: rQrCodeQrCodeTagTableStub,
        /**
         * HOS-2679 — the two non-column filters of the admin QR list. Imported by
         * `QrCodeService` (through `qr-code.organize`); the stubs answer marker
         * objects so a route test can assert WHICH filter reached the query.
         */
        buildQrCodeUtmCampaignCondition: vi.fn((input: { rawValues: readonly string[] }) => ({
            __qrFilter: 'utmCampaign',
            rawValues: [...input.rawValues]
        })),
        buildQrCodeTagFilterCondition: vi.fn((input: { tagIds: readonly string[] }) => ({
            __qrFilter: 'tagIds',
            tagIds: [...input.tagIds]
        })),

        /**
         * Venue catalog-membership clause builders (HOS-1054).
         *
         * This factory is an explicit INVENTORY of `@repo/db`'s surface, not a
         * passthrough, so any production import it does not name resolves to a
         * hard vitest error ("No <x> export is defined on the @repo/db mock")
         * the moment the importing line runs.
         *
         * That is not a cosmetic gap. `VenueService._executeCount` is on the
         * path the venue and experience limits middleware takes to count an owner's listings,
         * and since HOS-1078 that middleware fails CLOSED — so a missing export
         * here surfaces as a **503 on listing creation**, which reads as a broken
         * route rather than as an unstubbed helper. Same species of failure the
         * awaitable-builder note above documents.
         *
         * Shape-only stubs, mirroring `safeIlike`: enough for a WHERE builder to
         * hold, and inspectable by a test that asserts on the emitted condition.
         * `buildVenueCatalogConditions` reproduces the real contract that
         * matters to callers — an EMPTY array when no filter is active, so the
         * no-filter path (every limits-middleware count) stays identical to
         * before the filter existed.
         */
        buildVenueFeatureIntersectionClause: vi.fn((featureIds: readonly string[]) => ({
            type: 'venueFeatureIntersection',
            featureIds
        })),
        buildVenueAmenityIntersectionClause: vi.fn((amenityIds: readonly string[]) => ({
            type: 'venueAmenityIntersection',
            amenityIds
        })),
        buildVenueCatalogConditions: vi.fn(
            ({
                amenities,
                features
            }: {
                readonly amenities?: readonly string[];
                readonly features?: readonly string[];
            }) => {
                const conditions: unknown[] = [];
                if (amenities && amenities.length > 0) {
                    conditions.push({
                        type: 'venueAmenityIntersection',
                        amenityIds: amenities
                    });
                }
                if (features && features.length > 0) {
                    conditions.push({
                        type: 'venueFeatureIntersection',
                        featureIds: features
                    });
                }
                return conditions;
            }
        ),
        /**
         * Experience catalog-membership clause builders (HOS-2085). Same
         * reason as the venue ones above: `ExperienceService._executeCount`
         * sits on the limits-middleware path, so an unnamed export is a 503.
         * An EMPTY array when no filter is active keeps the no-filter path
         * identical to before the filter existed.
         */
        buildExperienceFeatureIntersectionClause: vi.fn((featureIds: readonly string[]) => ({
            type: 'experienceFeatureIntersection',
            featureIds
        })),
        buildExperienceAmenityIntersectionClause: vi.fn((amenityIds: readonly string[]) => ({
            type: 'experienceAmenityIntersection',
            amenityIds
        })),
        buildExperienceCatalogConditions: vi.fn(
            ({
                amenities,
                features
            }: {
                readonly amenities?: readonly string[];
                readonly features?: readonly string[];
            }) => {
                const conditions: unknown[] = [];
                if (amenities && amenities.length > 0) {
                    conditions.push({
                        type: 'experienceAmenityIntersection',
                        amenityIds: amenities
                    });
                }
                if (features && features.length > 0) {
                    conditions.push({
                        type: 'experienceFeatureIntersection',
                        featureIds: features
                    });
                }
                return conditions;
            }
        ),
        /**
         * Venue business-line clause builder (HOS-1787 leaves 7.1 and 6.8).
         *
         * `VenueService` calls it from both the admin search and the public
         * `_executeSearch` / `_executeCount`. It must be named here for the same
         * reason as the catalog builders above: an unnamed export resolves to a
         * hard vitest error the moment the production line runs, which surfaces
         * as a 500 instead of a 400/200 assertion.
         *
         * Shape-only stub: `undefined` when no line is requested, mirroring the
         * real builder's no-filter behaviour.
         */
        buildVenueBusinessLineCondition: vi.fn(
            ({ businessLine }: { readonly businessLine?: string }) =>
                businessLine === undefined ? undefined : { type: 'venueBusinessLine', businessLine }
        ),
        /**
         * Simulates withTransaction by executing the callback with a stub tx client.
         * The stub tx client supports the same chained query builder methods as getDb().
         * This allows withServiceTransaction (which calls withTransaction internally)
         * to work in unit tests without a real database connection.
         */
        withTransaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => {
            const txStub = {
                select: vi.fn().mockReturnThis(),
                from: vi.fn().mockReturnThis(),
                where: vi.fn().mockResolvedValue([]),
                innerJoin: vi.fn().mockReturnThis(),
                limit: vi.fn().mockResolvedValue([]),
                orderBy: vi.fn().mockReturnThis(),
                execute: vi.fn().mockResolvedValue(undefined),
                insert: vi.fn().mockReturnThis(),
                values: vi.fn().mockResolvedValue(undefined),
                returning: vi.fn().mockResolvedValue([]),
                update: vi.fn().mockReturnThis(),
                set: vi.fn().mockReturnThis(),
                delete: vi.fn().mockReturnThis()
            };
            return callback(txStub);
        }),

        // Re-export drizzle-orm operators (commonly used)
        sql: vi.fn(),
        eq: vi.fn((a: string, b: unknown) => ({ type: 'eq', left: a, right: b })),
        // HOS-1012 T-022: the trial supersede excludes the row being activated
        // with `ne(id, activatedId)`; without this export the whole webhook
        // activation path throws "No 'ne' export is defined on the @repo/db mock".
        ne: vi.fn((a: string, b: unknown) => ({ type: 'ne', left: a, right: b })),
        and: vi.fn((...args: unknown[]) => ({ type: 'and', conditions: args })),
        or: vi.fn((...args: unknown[]) => ({ type: 'or', conditions: args })),
        ilike: vi.fn((a: string, b: string) => ({ type: 'ilike', column: a, pattern: b })),
        desc: vi.fn((a: string) => ({ type: 'desc', column: a })),
        asc: vi.fn((a: string) => ({ type: 'asc', column: a })),
        count: vi.fn(),
        gte: vi.fn((a: string, b: unknown) => ({ type: 'gte', left: a, right: b })),
        // HOS-847 PR 7b: `loadDeferredAddonGrants` selects rows whose paid
        // period has NOT elapsed with `gt(currentPeriodEnd, now)`. A missing
        // export here would not fail loudly — the helper runs inside a
        // try/catch, so `gt is not a function` would be swallowed into its
        // degraded path and every deferred add-on would silently grant nothing
        // (the HOS-702 shape).
        gt: vi.fn((a: string, b: unknown) => ({ type: 'gt', left: a, right: b })),
        lt: vi.fn((a: string, b: unknown) => ({ type: 'lt', left: a, right: b })),
        lte: vi.fn((a: string, b: unknown) => ({ type: 'lte', left: a, right: b })),
        isNull: vi.fn((a: string) => ({ type: 'isNull', column: a })),
        // HOS-1326: the shared `mp_subscription_id` predicates. Rendered as the
        // same plain descriptors as the operators around them so a test can
        // evaluate the condition tree a query actually built (see
        // `test/helpers/drizzle-condition.ts`). Their REAL emitted SQL is pinned
        // by `packages/db/test/billing-subscription-conditions.test.ts`, which is
        // what stops these stubs from drifting away from the thing they stand in
        // for — the column can hold `''` as well as NULL, and a stub that forgot
        // the second half would re-certify exactly the bug they exist to prevent.
        hasNoLinkedPreapprovalCondition: vi.fn(() => ({
            type: 'or',
            conditions: [
                { type: 'isNull', column: 'mp_subscription_id' },
                { type: 'eq', left: 'mp_subscription_id', right: '' }
            ]
        })),
        hasLinkedPreapprovalCondition: vi.fn(() => ({
            type: 'and',
            conditions: [
                { type: 'isNotNull', column: 'mp_subscription_id' },
                { type: 'ne', left: 'mp_subscription_id', right: '' }
            ]
        })),
        isNotNull: vi.fn((a: string) => ({ type: 'isNotNull', column: a })),
        // HOS-934: hydrateSubscriptionProductDomains() batches its recovery
        // query with `inArray(billingSubscriptions.id, ids)`. Without this
        // export, any test that exercises the real (pass-through) hydration
        // helper throws "No 'inArray' export is defined on the @repo/db mock".
        inArray: vi.fn((a: string, b: readonly unknown[]) => ({
            type: 'inArray',
            column: a,
            values: b
        })),

        // Every photo deletion asks whether another row still shows the file.
        // Nothing does by default; a test that needs a use overrides it per call.
        mediaUsageModel: {
            isFileInUse: vi.fn(async () => false),
            isFolderInUse: vi.fn(async () => false)
        },

        // HOS-1499: every listing create/update records the owner act through
        // this singleton; without it a real service under this mock throws
        // "Cannot read properties of undefined (reading 'insert')".
        domainEventModel: {
            insert: vi.fn(async () => ({})),
            findByEntity: vi.fn(async () => []),
            findByCorrelationId: vi.fn(async () => [])
        },

        // Mock BaseModel class
        BaseModel: class MockBaseModel {
            public table = {};
            public entityName = 'mock';
            public getTableName() {
                return 'mock_table';
            }
        },

        // Mock UserModel
        UserModel: class MockUserModel {
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown) {
                return { id: 'user_mock_id', email: 'mock@example.com', createdAt: new Date() };
            }
            async update(_id: string, _data: unknown) {
                return { id: _id, updatedAt: new Date() };
            }
            async delete(_id: string) {
                return { id: _id, deletedAt: new Date() };
            }
            async findByEmail(_email: string) {
                return null;
            }
            /**
             * HOS-375 T-012 — backs `UserService.listPublicAuthors`, which the
             * public `/api/v1/public/authors` route calls directly. The real
             * model returns `{ items: PublicAuthorListItem[], total: number }`
             * (see `packages/db/src/models/user/user.model.ts`); this mirrors
             * that shape field-for-field rather than the route's
             * `{ items, pagination }` envelope, since the ENVELOPE is built by
             * `UserService.listPublicAuthors` itself, one layer up from here.
             * A mock returning the wrong shape is exactly how the sibling
             * `events/author/:id` route stayed broken for months (see
             * `apps/api/test/routes/event/public/getByAuthor.test.ts`).
             */
            async listPublicAuthors(_options: { page: number; pageSize: number }) {
                return { items: [], total: 0 };
            }
        },

        // Mock AccommodationModel — instantiated at module scope in
        // routes/user/protected/reviews.ts, so it must exist on the mock or
        // initApp() fails to load (breaking collection for every route test).
        AccommodationModel: class MockAccommodationModel {
            async findById(_id: string) {
                return null;
            }
            async findByIds(_ids: readonly string[]) {
                return [];
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
        },

        // Mock AccommodationMediaModel (SPEC-204) — instantiated in the
        // AccommodationService constructor, so it must exist on the mock or
        // initApp() fails to load (breaking collection for every route test).
        AccommodationMediaModel: class MockAccommodationMediaModel {
            async findByAccommodation(_accommodationId: string) {
                return { items: [], total: 0 };
            }
            async findFeatured(_accommodationId: string) {
                return null;
            }
            async findByAccommodations(_input: unknown) {
                return new Map();
            }
            async create(_data: unknown, _tx?: unknown) {
                return null;
            }
            async hardDelete(_filters: unknown, _tx?: unknown) {
                return undefined;
            }
        },

        // HOS-390: relational content media, the post/event twins of
        // AccommodationMediaModel above. PostService and EventService instantiate
        // them in their constructors, so a mock without them fails at MODULE LOAD
        // for every test that touches a post or event route — and the suite then
        // reports "0 tests" rather than a failure, which reads like a pass.
        PostMediaModel: class MockPostMediaModel {
            async findByPost(_input: unknown) {
                return { items: [], total: 0 };
            }
            async findFeatured(_input: unknown) {
                return null;
            }
            async findByPosts(_input: unknown) {
                return new Map();
            }
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown, _tx?: unknown) {
                return null;
            }
            async update(_filters: unknown, _data: unknown, _tx?: unknown) {
                return null;
            }
            async softDelete(_filters: unknown, _tx?: unknown) {
                return undefined;
            }
            async hardDelete(_filters: unknown, _tx?: unknown) {
                return undefined;
            }
        },

        EventMediaModel: class MockEventMediaModel {
            async findByEvent(_input: unknown) {
                return { items: [], total: 0 };
            }
            async findFeatured(_input: unknown) {
                return null;
            }
            async findByEvents(_input: unknown) {
                return new Map();
            }
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown, _tx?: unknown) {
                return null;
            }
            async update(_filters: unknown, _data: unknown, _tx?: unknown) {
                return null;
            }
            async softDelete(_filters: unknown, _tx?: unknown) {
                return undefined;
            }
            async hardDelete(_filters: unknown, _tx?: unknown) {
                return undefined;
            }
        },

        // Mock DestinationModel — same module-scope instantiation in reviews.ts.
        DestinationModel: class MockDestinationModel {
            async findById(_id: string) {
                return null;
            }
            async findByIds(_ids: readonly string[]) {
                return [];
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
        },

        // Mock EntitySlugHistoryModel (HOS-3080) — a slug-changing update in a
        // route test records the retired slug; with no DB there is nothing to
        // record into, and the resolver finds no history.
        EntitySlugHistoryModel: class MockEntitySlugHistoryModel {
            async lockCurrentSlug(_input: unknown) {
                return null;
            }
            async recordRetiredSlug(_input: unknown) {
                return null;
            }
            async findEntityIdByOldSlug(_input: unknown) {
                return null;
            }
        },

        // Mock TagModel
        TagModel: class MockTagModel {
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async findBySlug(_slug: string) {
                return null;
            }
            async create(_data: unknown) {
                return {
                    id: 'tag_mock_id',
                    name: 'Mock Tag',
                    slug: 'mock-tag',
                    createdAt: new Date()
                };
            }
            async update(_id: string, _data: unknown) {
                return { id: _id, updatedAt: new Date() };
            }
            async delete(_id: string) {
                return { id: _id, deletedAt: new Date() };
            }
        },

        // HOS-3020: imported at module load by the WhatsApp webhook ingestion and the
        // spend alert cron. Writes reject, like any model with no database.
        whatsappMessagePricingModel: {
            recordStatus: vi.fn().mockRejectedValue(new Error('no database')),
            countBillableByCategory: vi.fn().mockResolvedValue([])
        },
        whatsappSpendAlertModel: {
            claim: vi.fn().mockResolvedValue(false),
            listByMonth: vi.fn().mockResolvedValue([]),
            markEmailSent: vi.fn().mockResolvedValue(undefined)
        },
        /**
         * HOS-1057 — Mock ExperienceCertificateModel.
         *
         * This mock is an explicit INVENTORY: an export missing from it arrives
         * `undefined`, and the `new ExperienceCertificateModel()` inside the
         * service-core certificate helpers then throws at CALL time rather than
         * at import time — which reads as a broken handler instead of a missing
         * stub. Registered here so the certificate route tests exercise the real
         * chain up to the database and no further.
         */
        ExperienceCertificateModel: class MockExperienceCertificateModel {
            async findOne(_where: unknown) {
                return null;
            }
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async count(_filters: unknown) {
                return 0;
            }
            async create(_data: unknown) {
                return { id: 'experience_certificate_mock_id', createdAt: new Date() };
            }
            async update(_id: string, _data: unknown) {
                return { id: _id, updatedAt: new Date() };
            }
        },

        /**
         * HOS-981 — Mock QrCodeModel.
         *
         * Needed by every `apps/api` test that boots the app, not just the QR
         * ones: `routes/index.ts` imports the public QR router, whose module
         * scope constructs a `QrCodeService`, whose constructor does
         * `new QrCodeModel()`. Without this entry that construction throws
         * `No "QrCodeModel" export is defined on the "@repo/db" mock` at import
         * time, so the failure lands on whichever unrelated route test happens
         * to pull the app in — which is why omitting it reddened all five unit
         * shards rather than one file.
         */
        QrCodeModel: class MockQrCodeModel {
            /**
             * `adminList` calls this to validate the requested sort field
             * against the real columns. Returning `undefined` makes
             * `Object.hasOwn(table, sortBy)` throw a bare TypeError that
             * surfaces as a 500 with no mention of the table — so the stub
             * answers with the same object `qrCodes` exports.
             */
            getTable() {
                return qrCodesTableStub;
            }
            async findOne(_where: unknown) {
                return null;
            }
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async count(_filters: unknown) {
                return 0;
            }
            /** HOS-2679 — the campaign dropdown's read. */
            async findDistinctRawUtmCampaigns() {
                return [];
            }
            /**
             * Echoes the written row back (HOS-981 PR 4).
             *
             * The bare `{id, createdAt}` this used to answer was enough while
             * nothing read the result, but `getOrCreateForEntity` returns the
             * created row straight to the caller — and a stub that drops `slug`
             * makes the provider QR route render a code for `undefined` while
             * every assertion about it still passes. Spreading the input keeps
             * the stub honest about what a real insert returns without teaching
             * it any schema.
             */
            async create(data: unknown) {
                return {
                    id: 'qr_code_mock_id',
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    ...(data as Record<string, unknown>)
                };
            }
            async update(_id: string, _data: unknown) {
                return { id: _id, updatedAt: new Date() };
            }
        },

        /**
         * HOS-981 — Mock QrCodeScanModel. Same construction path as
         * `QrCodeModel` above: the service instantiates both in its
         * constructor. Append-only, so it carries no soft-delete or audit
         * methods.
         */
        /**
         * HOS-2679 — Mock QrCodeTagModel / RQrCodeQrCodeTagModel. Same
         * construction path as `QrCodeModel`: `QrCodeService` and
         * `QrCodeTagService` build them in their constructors at import time.
         */
        QrCodeTagModel: class MockQrCodeTagModel {
            getTable() {
                return qrCodeTagsTableStub;
            }
            async findById(_id: string) {
                return null;
            }
            async findOne(_where: unknown) {
                return null;
            }
            async findLiveBySlug(_slug: string) {
                return null;
            }
            async countLiveByIds(_ids: readonly string[]) {
                return 0;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async count(_filters: unknown) {
                return 0;
            }
        },
        RQrCodeQrCodeTagModel: class MockRQrCodeQrCodeTagModel {
            async setTagsForQrCode(_qrCodeId: string, _tagIds: readonly string[]) {
                return undefined;
            }
            async findTagRefsByQrCodeIds(_ids: readonly string[]) {
                return new Map();
            }
        },

        QrCodeScanModel: class MockQrCodeScanModel {
            async create(_data: unknown) {
                return { id: 'qr_code_scan_mock_id', scannedAt: new Date() };
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async count(_filters: unknown) {
                return 0;
            }
        },

        // Mock REntityTagModel
        REntityTagModel: class MockREntityTagModel {
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown) {
                return { id: 'r_entity_tag_mock_id', createdAt: new Date() };
            }
            async delete(_id: string) {
                return { id: _id, deletedAt: new Date() };
            }
        },

        // SPEC-086 — Mock PostTagModel (separate subsystem from user-tags)
        PostTagModel: class MockPostTagModel {
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async findBySlug(_slug: string) {
                return null;
            }
            async findActive() {
                return [];
            }
            async findActiveWithCounts() {
                return [];
            }
            async getImpactCount(_id: string) {
                return 0;
            }
            async create(_data: unknown) {
                return { id: 'post_tag_mock_id', createdAt: new Date() };
            }
            async update(_id: string, _data: unknown) {
                return { id: _id, updatedAt: new Date() };
            }
            async delete(_id: string) {
                return { id: _id };
            }
        },

        // SPEC-086 — Mock RPostPostTagModel (post→postTag join)
        RPostPostTagModel: class MockRPostPostTagModel {
            async setTagsForPost(_postId: string, _postTagIds: string[]) {
                return undefined;
            }
            async removeTagFromPost(_postId: string, _postTagId: string) {
                return undefined;
            }
            async findByPostId(_postId: string) {
                return [];
            }
            async findPostsByPostTagId(_postTagId: string) {
                return [];
            }
        },

        // Mock RRolePermissionModel (used by role-permissions-cache.ts)
        RRolePermissionModel: class MockRRolePermissionModel {
            async findAllRows(_input: unknown) {
                return [];
            }
            async findAll(_filters: unknown, _opts?: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown) {
                return { id: 'r_role_permission_mock_id', createdAt: new Date() };
            }
            async delete(_id: string) {
                return { id: _id, deletedAt: new Date() };
            }
        },

        // Mock RUserPermissionModel
        RUserPermissionModel: class MockRUserPermissionModel {
            async findAllRows(_input: unknown) {
                return [];
            }
            async findAll(_filters: unknown, _opts?: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown) {
                return { id: 'r_user_permission_mock_id', createdAt: new Date() };
            }
            async delete(_id: string) {
                return { id: _id, deletedAt: new Date() };
            }
        },

        // Mock CronRunModel (SPEC-161). Required so initApp() can construct the
        // cron service during route-test bootstrap; the methods are only exercised
        // by cron unit tests, so empty defaults are sufficient here.
        CronRunModel: class MockCronRunModel {
            async listRuns(_filters?: unknown, _opts?: unknown) {
                return { items: [], total: 0 };
            }
            async getLatestRunPerJob() {
                return [];
            }
            async getRecentFailures(_limit?: number) {
                return [];
            }
            async purgeOlderThan(_date: unknown) {
                return 0;
            }
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters?: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown) {
                return { id: 'cron_run_mock_id', createdAt: new Date() };
            }
        },

        // Mock UserBookmarkModel
        UserBookmarkModel: class MockUserBookmarkModel {
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown) {
                return { id: 'user_bookmark_mock_id', createdAt: new Date() };
            }
            async delete(_id: string) {
                return { id: _id, deletedAt: new Date() };
            }
        },

        // Mock UserBookmarkCollectionModel
        UserBookmarkCollectionModel: class MockUserBookmarkCollectionModel {
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown) {
                return { id: 'user_bookmark_collection_mock_id', createdAt: new Date() };
            }
            async update(_id: string, _data: unknown) {
                return { id: _id, updatedAt: new Date() };
            }
            async delete(_id: string) {
                return { id: _id, deletedAt: new Date() };
            }
        },

        // SPEC-289: UserSearchHistoryModel — instantiated at module scope in
        // routes/accommodation/public/list.ts (SearchHistoryService constructor).
        // Expose both a class (for new UserSearchHistoryModel()) and a singleton
        // (for the `userSearchHistoryModel` import) so initApp() loads cleanly.
        UserSearchHistoryModel: class MockUserSearchHistoryModel {
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown, _pagination?: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown, _tx?: unknown) {
                return { id: 'search_history_mock_id', createdAt: new Date() };
            }
            async hardDelete(_filters: unknown, _tx?: unknown) {
                return 0;
            }
            async count(_filters: unknown, _opts?: unknown) {
                return 0;
            }
            raw = vi.fn().mockResolvedValue(undefined);
        },
        userSearchHistoryModel: {
            findById: vi.fn().mockResolvedValue(null),
            findAll: vi.fn().mockResolvedValue({ items: [], total: 0 }),
            create: vi
                .fn()
                .mockResolvedValue({ id: 'search_history_mock_id', createdAt: new Date() }),
            hardDelete: vi.fn().mockResolvedValue(0),
            count: vi.fn().mockResolvedValue(0),
            raw: vi.fn().mockResolvedValue(undefined)
        },

        // HOS-2184 T-026: OauthConnectionModel — read as the default model of
        // AiConnectionService, which routes/ai-connection instantiates at module
        // scope. Present so initApp() loads; tests that need data inject their own.
        OauthConnectionModel: class MockOauthConnectionModel {
            async listForUser(_input: unknown) {
                return [];
            }
            async revokeForUser(_input: unknown) {
                return { consents: 0, refreshTokens: 0, accessTokens: 0 };
            }
        },
        oauthConnectionModel: {
            listForUser: vi.fn().mockResolvedValue([]),
            revokeForUser: vi
                .fn()
                .mockResolvedValue({ consents: 0, refreshTokens: 0, accessTokens: 0 })
        },
        // HOS-2184: the shared `userModel` — read as the default user model of
        // AiConnectionService (post-password-reset review), instantiated at
        // module scope by routes/ai-connection, and by lib/auth-password-reset-ai-review.
        userModel: {
            findById: vi.fn().mockResolvedValue(null),
            update: vi.fn().mockResolvedValue(null)
        },

        // Mock UserIdentityModel
        UserIdentityModel: class MockUserIdentityModel {
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
        },

        // Mock ExchangeRateModel
        ExchangeRateModel: class MockExchangeRateModel {
            async create(_data: unknown) {
                return {
                    id: 'rate_mock_id',
                    fromCurrency: 'USD',
                    toCurrency: 'ARS',
                    rate: 1180.5,
                    inverseRate: 0.000847,
                    rateType: 'blue',
                    source: 'MANUAL',
                    isManualOverride: true,
                    fetchedAt: new Date(),
                    createdAt: new Date(),
                    updatedAt: new Date()
                };
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async findById(_id: string) {
                return null;
            }
            async update(_id: string, _data: unknown) {
                return {
                    id: 'rate_mock_id',
                    fromCurrency: 'USD',
                    toCurrency: 'ARS',
                    rate: 1180.5,
                    inverseRate: 0.000847,
                    rateType: 'blue',
                    source: 'MANUAL',
                    isManualOverride: true,
                    fetchedAt: new Date(),
                    createdAt: new Date(),
                    updatedAt: new Date()
                };
            }
            async delete(_id: string) {
                return { id: _id, deletedAt: new Date() };
            }
        },

        // Accommodation table stubs
        accommodations: {
            id: 'id',
            ownerId: 'owner_id',
            publicationStatus: 'publication_status',
            deletedAt: 'deleted_at',
            updatedAt: 'updated_at'
        },

        // SPEC-204 T-008: plan-photo-restriction.service dual-writes archive/restore
        // state into `accommodation_media` in the same transaction. Route tests that
        // load initApp() need this table stub present so the SUT import doesn't throw
        // "[vitest] No 'accommodationMedia' export is defined on the '@repo/db' mock".
        accommodationMedia: {
            accommodationId: 'accommodation_id',
            url: 'url',
            state: 'state',
            archivedAt: 'archived_at',
            isFeatured: 'is_featured',
            sortOrder: 'sort_order',
            updatedAt: 'updated_at',
            deletedAt: 'deleted_at'
        },

        // Owner promotions table stubs
        ownerPromotions: {
            id: 'id',
            ownerId: 'owner_id',
            lifecycleState: 'lifecycle_state',
            deletedAt: 'deleted_at',
            updatedAt: 'updated_at'
        },

        // Billing schema stubs
        billingAddonPurchases: billingAddonPurchasesCols,
        notificationLogs: notificationLogsCols,
        billingAuditLogs: {
            action: 'action',
            entityType: 'entityType',
            entityId: 'entityId',
            actorId: 'actorId',
            metadata: 'metadata',
            livemode: 'livemode',
            createdAt: 'createdAt'
        },

        // Newsletter campaigns table stubs (SPEC-101 T-101-27)
        newsletterCampaigns: {
            id: 'id',
            title: 'title',
            subject: 'subject',
            bodyJson: 'body_json',
            status: 'status',
            localeFilter: 'locale_filter',
            totalRecipients: 'total_recipients',
            totalSoftcapped: 'total_softcapped',
            sentAt: 'sent_at',
            scheduledFor: 'scheduled_for',
            createdBy: 'created_by',
            createdAt: 'created_at',
            updatedAt: 'updated_at',
            deletedAt: 'deleted_at'
        },

        // Subscription webhook processing stubs
        billingSubscriptions: {
            id: 'id',
            customerId: 'customer_id',
            planId: 'plan_id',
            status: 'status',
            billingInterval: 'billing_interval',
            currentPeriodStart: 'current_period_start',
            currentPeriodEnd: 'current_period_end',
            trialEnd: 'trial_end',
            productDomain: 'product_domain',
            mpSubscriptionId: 'mp_subscription_id',
            promoCodeId: 'promo_code_id',
            promoEffectRemainingCycles: 'promo_effect_remaining_cycles',
            cancelAtPeriodEnd: 'cancel_at_period_end',
            canceledAt: 'canceled_at',
            deletedAt: 'deleted_at',
            createdAt: 'created_at',
            updatedAt: 'updated_at'
        },

        // HOS-1272: the Path C correlation row `checkout-idempotency.ts` reads
        // (`loadCorrelationRow`) to decide whether an in-flight checkout's
        // share link may be handed back. Imported at module scope by
        // `subscription-checkout.service.ts` (via `checkout-idempotency.ts`),
        // so any test that boots the accommodation/venue/experience/partner checkout
        // path resolves it through this mock — column-marker stub only, same
        // shape as `billingSubscriptions` above; the generic `getDb()` builder
        // resolves every `.limit()` to `[]` regardless of table.
        billingPendingCheckouts: {
            localSubscriptionId: 'local_subscription_id',
            customerId: 'customer_id',
            planId: 'plan_id',
            mpPreapprovalPlanId: 'mp_preapproval_plan_id',
            nonce: 'nonce',
            status: 'status',
            createdAt: 'created_at',
            expiresAt: 'expires_at',
            pendingDiscount: 'pending_discount',
            pendingTrialExtension: 'pending_trial_extension'
        },

        // Admin billing VIEW service (HOS-474) joins these four to turn qzpay's
        // customerId/planId into a user and a plan. They are imported at module
        // scope by the payments/subscriptions view routes, so EVERY test that
        // boots the API route tree resolves them through this mock — not only
        // the billing ones.
        billingPayments: {
            id: 'id',
            customerId: 'customer_id',
            subscriptionId: 'subscription_id',
            invoiceId: 'invoice_id',
            amount: 'amount',
            currency: 'currency',
            refundedAmount: 'refunded_amount',
            status: 'status',
            provider: 'provider',
            providerPaymentIds: 'provider_payment_ids',
            createdAt: 'created_at',
            deletedAt: 'deleted_at'
        },
        billingCustomers: {
            id: 'id',
            externalId: 'external_id',
            email: 'email',
            name: 'name',
            deletedAt: 'deleted_at'
        },

        // HOS-1084: the shared subscription-status cache. Imported at module
        // scope by `entity-subscription-cache.service.ts`, which the public
        // accommodation routes reach through `owner-entitlement.ts` — so every
        // test that boots the route tree resolves it through this mock.
        entitySubscriptions: {
            id: 'id',
            subscriptionId: 'subscription_id',
            productDomain: 'product_domain',
            entityType: 'entity_type',
            entityId: 'entity_id',
            status: 'status',
            planId: 'plan_id',
            createdAt: 'created_at',
            updatedAt: 'updated_at'
        },
        ENTITY_SUBSCRIPTION_STATUS_NONE: 'none',
        // SPEC-271: the partner half of the same bridge, one row per partner
        // (UNIQUE `partner_id`). Imported at module scope by
        // `subscription-domain-carry-forward.ts` (HOS-1287), which every
        // partner mint/retry path now goes through — without it the module
        // resolves the table as `undefined` and the insert throws.
        partnerSubscriptions: {
            id: 'id',
            subscriptionId: 'subscription_id',
            productDomain: 'product_domain',
            partnerId: 'partner_id',
            status: 'status',
            createdAt: 'created_at',
            updatedAt: 'updated_at'
        },
        billingPlans: {
            id: 'id',
            name: 'name',
            displayName: 'display_name',
            monthlyPriceArs: 'monthly_price_ars',
            annualPriceArs: 'annual_price_ars',
            productDomain: 'product_domain',
            deletedAt: 'deleted_at'
        },
        users: {
            id: 'id',
            email: 'email',
            displayName: 'display_name',
            firstName: 'first_name',
            lastName: 'last_name',
            deletedAt: 'deleted_at'
        },

        // Shared amenity/feature catalog and the venue and experience junction tables the
        // public detail routes join against (HOS-1072). Column-name stubs only:
        // this mock replaces the WHOLE `@repo/db` module, so a table it does not
        // name arrives as `undefined` and the first `eq(table.column, …)` throws
        // — which surfaces as a 500 from a route whose own logic is fine.
        amenities: {
            id: 'id',
            slug: 'slug',
            icon: 'icon',
            displayWeight: 'display_weight'
        },
        features: {
            id: 'id',
            slug: 'slug',
            icon: 'icon',
            displayWeight: 'display_weight'
        },
        rVenueAmenity: {
            venueId: 'venue_id',
            amenityId: 'amenity_id'
        },
        rVenueFeature: {
            venueId: 'venue_id',
            featureId: 'feature_id',
            hostReWriteName: 'host_rewrite_name',
            comments: 'comments'
        },
        rExperienceAmenity: {
            experienceId: 'experience_id',
            amenityId: 'amenity_id'
        },
        rExperienceFeature: {
            experienceId: 'experience_id',
            featureId: 'feature_id',
            hostReWriteName: 'host_rewrite_name',
            comments: 'comments'
        },

        // Promo code effect columns (HOS-75 T-022) — typed Drizzle columns as
        // of @qazuor/qzpay-drizzle 1.11.0.
        billingPromoCodes: {
            id: 'id',
            code: 'code',
            effectKind: 'effect_kind',
            valueKind: 'value_kind',
            value: 'value',
            durationCycles: 'duration_cycles',
            extraDays: 'extra_days'
        },
        billingSubscriptionEvents: {
            id: 'id',
            subscriptionId: 'subscription_id',
            eventType: 'event_type',
            previousStatus: 'previous_status',
            newStatus: 'new_status',
            triggerSource: 'trigger_source',
            providerEventId: 'provider_event_id',
            metadata: 'metadata',
            createdAt: 'created_at'
        },

        // Better Auth verifications table stub (SPEC-118 reset-password check).
        verifications: {
            id: 'id',
            identifier: 'identifier',
            value: 'value',
            expiresAt: 'expires_at',
            createdAt: 'created_at',
            updatedAt: 'updated_at'
        },

        // SPEC-156 T-002 PlatformSettingsModel stub. Instantiated at module
        // scope by PlatformSettingsService when the public announcements
        // route loads, so a minimal class with no-op CRUD is enough — tests
        // that hit /api/v1/public/announcements with this mock will see empty
        // announcement lists.
        PlatformSettingsModel: class MockPlatformSettingsModel {
            async findByKey(_key: string) {
                return undefined;
            }
            async upsertByKey(key: string, value: unknown, actorId: string) {
                return {
                    key,
                    value,
                    updatedAt: new Date(),
                    updatedBy: actorId
                };
            }
        },

        // HOS-3217: instantiated at module scope by PublicStatsService when the
        // public stats routes load. Empty reads: the endpoint shows its empty state.
        PublicStatsSnapshotModel: class MockPublicStatsSnapshotModel {
            async findLatestByRange(_input: unknown) {
                return [];
            }
            async findLatestRow() {
                return undefined;
            }
            async upsertDay(_input: unknown) {
                return 0;
            }
            async purgeBefore(_input: unknown) {
                return 0;
            }
        },

        // HOS-3217 F2: instantiated at module scope by PublicStatsAccessLinkService when the
        // access link routes load. Empty reads: every token is unknown.
        PublicStatsAccessLinkModel: class MockPublicStatsAccessLinkModel {
            async insertLink(_input: unknown) {
                throw new Error('PublicStatsAccessLinkModel.insertLink is not stubbed');
            }
            async findByTokenHash(_input: unknown) {
                return undefined;
            }
            async listWithCreator(_input?: unknown) {
                return [];
            }
            async findByIdWithCreator(_input: unknown) {
                return undefined;
            }
            async revoke(_input: unknown) {
                return undefined;
            }
            async recordOpen(_input: unknown) {
                return false;
            }
        },

        // SPEC-156 T-001 platform_settings table stub.
        platformSettings: {
            key: 'key',
            value: 'value',
            updatedAt: 'updated_at',
            updatedBy: 'updated_by'
        },

        // SPEC-155 conversation models — instantiated at module scope by
        // ConversationService when conversation routes load. Minimal CRUD stubs so
        // initApp() can build the app for route-level tests (SPEC-169 harness fix).
        ConversationModel: class MockConversationModel {
            async findById(_id: string) {
                return null;
            }
            async findMergedInto(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async findOne(_filters: unknown) {
                return null;
            }
            async create(_data: unknown) {
                return { id: 'conversation_mock_id', createdAt: new Date() };
            }
            async update(_id: string, _data: unknown) {
                return { id: _id, updatedAt: new Date() };
            }
            async count(_filters: unknown) {
                return 0;
            }
        },
        MessageModel: class MockMessageModel {
            async findById(_id: string) {
                return null;
            }
            async findAll(_filters: unknown) {
                return { items: [], total: 0 };
            }
            async create(_data: unknown) {
                return { id: 'message_mock_id', createdAt: new Date() };
            }
            async count(_filters: unknown) {
                return 0;
            }
        },

        // SPEC-169 harness fix: remaining @repo/db models that are instantiated at module
        // scope when their routes load. They need no bespoke behavior for route-level tests,
        // so they share the GenericMockModel no-op stub. Keeping every model present lets
        // initApp() build the whole app (previously initApp threw on the first missing model,
        // so NO route test could collect).
        AccessTokenModel: GenericMockModel,
        AccommodationExternalListingModel: GenericMockModel,
        AccommodationExternalReputationModel: GenericMockModel,
        AccommodationFaqModel: GenericMockModel,
        AccommodationIaDataModel: GenericMockModel,
        AccommodationReviewModel: GenericMockModel,
        AccommodationReviewReplyModel: GenericMockModel,
        AmenityModel: GenericMockModel,
        AttractionModel: GenericMockModel,
        BillingAddonPurchaseModel: GenericMockModel,
        BillingDunningAttemptModel: GenericMockModel,
        NotificationLogModel: GenericMockModel,
        BillingSubscriptionEventModel: GenericMockModel,
        DestinationFaqModel: GenericMockModel,
        DestinationReviewModel: GenericMockModel,
        EntityCommentModel: GenericMockModel,
        EventLocationModel: GenericMockModel,
        EventModel: GenericMockModel,
        EventOrganizerModel: GenericMockModel,
        ExchangeRateConfigModel: GenericMockModel,
        FeatureFlagModel: GenericMockModel,
        FeatureModel: GenericMockModel,
        // HOS-919: the provider trade catalog services (and HostTradeService, which
        // now takes the category model) are instantiated at module scope by the
        // catalog and host-trade route trees.
        HostTradeCategoryGroupModel: GenericMockModel,
        HostTradeCategoryModel: GenericMockModel,
        HostTradeModel: GenericMockModel,
        NotificationScheduleModel: GenericMockModel,
        // HOS-278 §6.5: AllianceLeadService's constructor now also instantiates
        // PartnerModel (partner provisioning), so the whole alliance admin route
        // tree fails to load without it.
        PartnerModel: GenericMockModel,
        // HOS-377: PartnerMentionService is exported from the @repo/service-core
        // barrel, so EVERY test that imports anything from that package resolves
        // this model — not just the mentions tests. Omitting it failed 43 test
        // FILES at collection time across three shards, with zero failed
        // assertions, which is what that failure mode looks like from the
        // summary line.
        PartnerMentionModel: GenericMockModel,
        // HOS-2336: PartnerTypeService (catalog routes) and PartnerService (which
        // now validates and hydrates the type) instantiate it at module scope.
        PartnerTypeModel: GenericMockModel,
        OwnerPromotionModel: GenericMockModel,
        // HOS-113 T-021: PointOfInterestService (+ its default related model)
        // is instantiated at module scope by the new public POI routes, same
        // collection-breaking risk as every other model in this block.
        // HOS-139: PointOfInterestService's constructor now also instantiates
        // PoiCategoryModel + RPoiCategoryModel (category filter/type sync), so
        // they must be mockable here too, or the POI route tree fails to load.
        PoiCategoryModel: GenericMockModel,
        PointOfInterestModel: GenericMockModel,
        PostModel: GenericMockModel,
        PostSponsorModel: GenericMockModel,
        PostSponsorshipModel: GenericMockModel,
        RAccommodationAmenityModel: GenericMockModel,
        RAccommodationFeatureModel: GenericMockModel,
        RDestinationAttractionModel: GenericMockModel,
        RDestinationPointOfInterestModel: GenericMockModel,
        RPoiCategoryModel: GenericMockModel,
        RevalidationConfigModel: GenericMockModel,
        RevalidationLogModel: GenericMockModel,
        SponsorshipLevelModel: GenericMockModel,
        SponsorshipModel: GenericMockModel,
        SponsorshipPackageModel: GenericMockModel,

        // SPEC-286 T-005: AlertSubscriptionService instantiates
        // `new TouristPriceAlertModel()` at construction time when the
        // price-alert route module is loaded, same collection-breaking risk
        // as the other eagerly-instantiated models above.
        TouristPriceAlertModel: GenericMockModel,

        // SPEC-159 T-011: EntityViewModel singleton. Required so EntityViewService can
        // instantiate at module scope when the service-core barrel is loaded by any job
        // that imports @repo/service-core. The instance is returned directly (not a class)
        // because entityViewModel is a singleton, not a constructor.
        // getRecentlyViewedByUser added SPEC-284 T-001 — RecommendationService default-
        // injects this singleton at module scope, same collection-breaking risk as above.
        // rollUpMonth added HOS-1063 A-6 — view-monthly-rollup.job.ts calls it on
        // this singleton.
        entityViewModel: {
            insertView: vi.fn().mockResolvedValue({ id: 'ev_mock_id' }),
            getStatsForEntities: vi.fn().mockResolvedValue([]),
            purgeOlderThan: vi.fn().mockResolvedValue(0),
            rollUpMonth: vi.fn().mockResolvedValue(0),
            getRecentlyViewedByUser: vi.fn().mockResolvedValue({ accommodationIds: [] })
        },

        /*
         * HOS-1063 — the partner statistics trio.
         *
         * PartnerStatsService defaults all three of its models at CONSTRUCTION
         * time (`ctx.clickModel ?? new PartnerLogoClickModel()`), and
         * `routes/index.ts` imports the click-capture route, so every test that
         * mounts the router loads this constructor. A mock that omits the export
         * does not fail where the model is used — it fails at import with
         * `No "PartnerLogoClickModel" export is defined on the "@repo/db" mock`,
         * taking down suites that never touch partner statistics at all.
         *
         * The CLASSES are what the service news up; the lowercase singleton is
         * what the two cron jobs reach for. Both spellings have to exist.
         */
        PartnerLogoClickModel: class MockPartnerLogoClickModel {
            insertClick = vi.fn().mockResolvedValue({ id: 'plc_mock_id' });
            getStatsForPartner = vi.fn().mockResolvedValue({ total: 0, uniqueVisitors: 0 });
            purgeOlderThan = vi.fn().mockResolvedValue(0);
            rollUpMonth = vi.fn().mockResolvedValue(0);
        },

        /*
         * HOS-2256 — listing interactions. EntityInteractionService defaults its
         * three models at construction time and `routes/index.ts` imports the
         * capture route, so every suite that mounts the router needs these
         * exports (same failure mode as the partner trio above).
         */
        EntityInteractionModel: class MockEntityInteractionModel {
            insertInteraction = vi.fn().mockResolvedValue({ id: 'ei_mock_id' });
            purgeOlderThan = vi.fn().mockResolvedValue(0);
            rollUpMonth = vi.fn().mockResolvedValue(0);
        },

        entityInteractionModel: {
            insertInteraction: vi.fn().mockResolvedValue({ id: 'ei_mock_id' }),
            purgeOlderThan: vi.fn().mockResolvedValue(0),
            rollUpMonth: vi.fn().mockResolvedValue(0)
        },

        /*
         * HOS-2187 — favorite activity. UserBookmarkService defaults the model at
         * construction and the cron jobs reach for the singleton: both spellings.
         */
        EntityFavoriteActivityModel: class MockEntityFavoriteActivityModel {
            insertActivity = vi.fn().mockResolvedValue(undefined);
            getWindowStats = vi.fn().mockResolvedValue({ periodSaves: 0, daily: [] });
            getMeasurementStart = vi.fn().mockResolvedValue(null);
            purgeOlderThan = vi.fn().mockResolvedValue(0);
            rollUpMonth = vi.fn().mockResolvedValue(0);
        },

        entityFavoriteActivityModel: {
            insertActivity: vi.fn().mockResolvedValue(undefined),
            getWindowStats: vi.fn().mockResolvedValue({ periodSaves: 0, daily: [] }),
            getMeasurementStart: vi.fn().mockResolvedValue(null),
            purgeOlderThan: vi.fn().mockResolvedValue(0),
            rollUpMonth: vi.fn().mockResolvedValue(0)
        },

        EntityViewModel: class MockEntityViewModel {
            insertView = vi.fn().mockResolvedValue({ id: 'ev_mock_id' });
            getStatsForEntities = vi.fn().mockResolvedValue([]);
            purgeOlderThan = vi.fn().mockResolvedValue(0);
            rollUpMonth = vi.fn().mockResolvedValue(0);
            getRecentlyViewedByUser = vi.fn().mockResolvedValue({ accommodationIds: [] });
        },

        partnerLogoClickModel: {
            insertClick: vi.fn().mockResolvedValue({ id: 'plc_mock_id' }),
            getStatsForPartner: vi.fn().mockResolvedValue({ total: 0, uniqueVisitors: 0 }),
            purgeOlderThan: vi.fn().mockResolvedValue(0),
            rollUpMonth: vi.fn().mockResolvedValue(0)
        },

        // SPEC-284: accommodationModel/destinationModel/userBookmarkModel singleton
        // instances. RecommendationService default-injects all three at module scope
        // (`accommodationModel as defaultAccommodationModel`, etc. from '@repo/db'), so
        // once the service-core barrel re-exports RecommendationService (T-006), every
        // route/job test that mocks '@repo/db' loads this module transitively and needs
        // these exports to exist. Return shapes mirror the real model methods used:
        // findTopRated → Accommodation[]; findAllWithRelations/findAll → {items, total};
        // findByIds → T[].
        accommodationModel: {
            findTopRated: vi.fn().mockResolvedValue([]),
            findAllWithRelations: vi.fn().mockResolvedValue({ items: [], total: 0 })
        },
        destinationModel: {
            findByIds: vi.fn().mockResolvedValue([])
        },
        userBookmarkModel: {
            findAll: vi.fn().mockResolvedValue({ items: [], total: 0 })
        },
        subscriptionModel: {
            existsAnyForUser: vi.fn().mockResolvedValue(false)
        },
        trials: { userId: 'user_id', vertical: 'vertical', emailPseudonym: 'email_pseudonym' },
        subscriptions: { userId: 'user_id', vertical: 'vertical', status: 'status' },

        // SPEC-243 T-011: UserPushTokenModel singleton. Required so UserService can
        // instantiate at module scope (pushTokenModel = userPushTokenModel) when the
        // service-core barrel is loaded by any route/job that imports it. Returned as
        // an instance (not a class) because userPushTokenModel is a singleton.
        userPushTokenModel: {
            upsertByToken: vi.fn().mockResolvedValue({ id: 'upt_mock_id' })
        },

        // SPEC-204 T-013/T-014: AccommodationMediaModel singleton. The relational
        // read hooks (_afterGetByField/_afterList/_afterSearch) and the admin/protected
        // media upload routes import this singleton at module scope and call
        // findByAccommodation/findByAccommodations. Exported as an instance (not a
        // class) because accommodationMediaModel is a singleton in @repo/db. Defaults
        // to an empty gallery; tests override per-case (e.g. the gallery-cap test).
        accommodationMediaModel: {
            findByAccommodation: vi.fn().mockResolvedValue({ items: [], total: 0 }),
            findByAccommodations: vi.fn().mockResolvedValue(new Map()),
            findFeatured: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue(null),
            hardDelete: vi.fn().mockResolvedValue(undefined)
        },

        // HOS-4469: the unit services of the protected accommodation router read these
        // singletons when they are built, at module scope.
        accommodationUnitGroupModel: { findByAccommodation: vi.fn().mockResolvedValue([]) },
        accommodationCommonAreaModel: { findByAccommodation: vi.fn().mockResolvedValue([]) },
        accommodationUnitModel: {
            findByAccommodation: vi.fn().mockResolvedValue([]),
            countUsingCap: vi.fn().mockResolvedValue(0)
        },
        // HOS-4049: the conversion service reads this singleton when it is built, at module scope.
        accommodationConversionModel: {},

        // HOS-390: relational content media singletons (post_media / event_media).
        postMediaModel: {
            findByPost: vi.fn().mockResolvedValue({ items: [], total: 0 }),
            findByPosts: vi.fn().mockResolvedValue(new Map()),
            findFeatured: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue(null),
            hardDelete: vi.fn().mockResolvedValue(undefined)
        },
        eventMediaModel: {
            findByEvent: vi.fn().mockResolvedValue({ items: [], total: 0 }),
            findByEvents: vi.fn().mockResolvedValue(new Map()),
            findFeatured: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue(null),
            hardDelete: vi.fn().mockResolvedValue(undefined)
        },

        // HOS-372: relational venue or experience media singletons, the venue/experience
        // twins of accommodationMediaModel above. VenueService and
        // ExperienceService resolve them in their constructors
        // (`mediaModel ?? venueMediaModel`), so a mock without them fails at
        // MODULE LOAD for every test that touches the venue and experience routes — the suite
        // reports "0 tests" rather than a failure, which reads like a pass.
        venueMediaModel: {
            findByVenue: vi.fn().mockResolvedValue({ items: [], total: 0 }),
            findByVenues: vi.fn().mockResolvedValue(new Map()),
            findFeatured: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue(null),
            hardDelete: vi.fn().mockResolvedValue(undefined)
        },
        experienceMediaModel: {
            findByExperience: vi.fn().mockResolvedValue({ items: [], total: 0 }),
            findByExperiences: vi.fn().mockResolvedValue(new Map()),
            findFeatured: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue(null),
            hardDelete: vi.fn().mockResolvedValue(undefined)
        },

        // HOS-1831's API application mounts the plan catalog routes while
        // constructing the route tree. These billing reads stay stubbed in
        // route tests; the mock must expose the singleton so unrelated
        // protected listing tests can initialize the real app.
        PlanCatalogModel: GenericMockModel,
        planCatalogModel: new GenericMockModel(),
        // HOS-2336: partner presence reads and partner-application approval use
        // the shared instance to resolve/hydrate the catalog type.
        partnerTypeModel: Object.assign(new GenericMockModel(), {
            findRefsByIds: async () => new Map(),
            findByIdForShare: async () => null
        }),

        // SPEC-239: Venue singleton model instances. VenueService,
        // VenueReviewService, and the standalone FAQ helpers access these at module
        // scope (via service constructor or direct import). They are exported as singleton
        // instances (not classes) in @repo/db — mirror that here with GenericMockModel
        // instances so initApp() can construct all venue routes without a real DB.
        venueModel: new VenueMockModel(),
        // HOS-2270: `OwnerPromotionService` (real in route tests that do not mock it)
        // and `VenuePromotionService` construct a `VenueModel` to validate the target
        // of a venue promotion; the CLASS has to be here or the route tree throws
        // "not a constructor" while it loads.
        VenueModel: GenericMockModel,
        ownerPromotionModel: Object.assign(new GenericMockModel(), {
            countActiveForAccommodationOwner: async () => 0
        }),
        // HOS-2589: the tourist-facing promotion reads (per-actor `visible` and
        // `listing`, search-badge presence, the weekly digest and the VIP pause).
        OwnerPromotionTouristModel: GenericMockModel,
        ownerPromotionTouristModel: Object.assign(new GenericMockModel(), {
            findActiveForVenueAllAudiences: async () => [],
            findActiveForExperienceAllAudiences: async () => [],
            findActiveListingPage: async () => ({ items: [], total: 0 }),
            findFirstActivatedBetween: async () => ({ items: [], total: 0 }),
            findPublicPlaces: async () => ({
                accommodations: new Map(),
                venues: new Map(),
                experiences: new Map()
            }),
            findAccommodationPromotionPresence: async () => new Map(),
            findActiveVipPromotions: async () => [],
            pauseVipPromotions: async () => []
        }),
        venues: VENUE_TABLE_COLUMNS,
        experiences: EXPERIENCE_TABLE_COLUMNS,
        venueReviewModel: new GenericMockModel(),
        // HOS-2707: the owner-reply services build these CLASSES in their
        // constructors (venue and experience halves), so initApp() needs them.
        VenueReviewModel: GenericMockModel,
        VenueReviewReplyModel: GenericMockModel,
        ExperienceReviewModel: GenericMockModel,
        ExperienceReviewReplyModel: GenericMockModel,
        rVenueAmenityModel: new GenericMockModel(),
        rVenueFeatureModel: new GenericMockModel(),

        // VenueFaqModel is also exported as a class (used by venue.faq.ts
        // helpers which accept a VenueModel instance and internally call a new
        // VenueFaqModel for FAQ CRUD). Expose both the class and singleton.
        VenueFaqModel: GenericMockModel,
        venueFaqModel: new GenericMockModel(),

        // HOS-895: the carta. `venue.menu.ts` constructs both of these
        // itself, exactly as the FAQ helper constructs `VenueFaqModel`, so
        // the CLASS has to be here or the menu routes throw "not a constructor"
        // at request time rather than failing a visible assertion. This object
        // is an explicit inventory of `@repo/db`: an export missing from it
        // arrives as `undefined`, not as an import error.
        VenueMenuSectionModel: GenericMockModel,
        venueMenuSectionModel: new GenericMockModel(),
        VenueMenuItemModel: GenericMockModel,
        venueMenuItemModel: new GenericMockModel(),

        // HOS-1042: the venue agenda. `venue.events.ts` constructs the
        // CLASS itself, same as the carta above, so it has to be in this
        // inventory or `new VenueEventModel()` throws "not a constructor"
        // at request time instead of failing a visible assertion.
        VenueEventModel: GenericMockModel,
        venueEventModel: new GenericMockModel(),

        // HOS-277: AllianceLeadModel — instantiated at module scope by
        // AllianceLeadService when the alliance lead routes load. A GenericMockModel
        // no-op stub is sufficient for route-level permission-gate tests (no real DB
        // data needed; the service layer is exercised via mock actor headers).
        AllianceLeadModel: GenericMockModel,

        // HOS-376: the benefit-usage + review half of the host-trade domain.
        // Their services construct these at module scope when the routes load,
        // and unlike HostTradeService they are NOT mocked in the service-core
        // mock — the real service code runs in route tests, which is the point.
        // (`HostTradeModel` is already declared further up.)
        HostTradeBenefitUsageModel: GenericMockModel,
        HostTradeReviewModel: GenericMockModel,
        HostTradeReviewReplyModel: GenericMockModel,

        // SPEC-240: Experience singleton model instances. ExperienceService,
        // ExperienceReviewService, and the standalone FAQ helpers access these at module
        // scope (via service constructor or direct import). They are exported as singleton
        // instances (not classes) in @repo/db — mirror that here so initApp() can
        // construct all experience routes without a real DB.
        experienceModel: new ExperienceMockModel(),
        experienceReviewModel: new ExperienceReviewMockModel(),
        // HOS-2476: `OwnerListingDashboardService` is constructed at module scope
        // by the `/mine/stats` routes and builds an `ExperienceModel` (the venue
        // half uses `VenueModel`, declared above); the CLASS has to be here or
        // the whole route tree throws while it loads.
        ExperienceModel: GenericMockModel,
        ExperienceDepartureModel: GenericMockModel,
        ExperienceGuideModel: GenericMockModel,
        ExperienceReservationModel: GenericMockModel,

        // HOS-1985: content-moderation term/threshold models (constructed by the
        // services' constructors, so the CLASSES must be in this inventory).
        ContentModerationTermModel: ContentModerationTermMockModel,
        ContentModerationThresholdModel: ContentModerationThresholdMockModel,
        rExperienceAmenityModel: new GenericMockModel(),
        rExperienceFeatureModel: new GenericMockModel(),

        // ExperienceFaqModel is also exported as a class (used by experience.faq.ts
        // helpers which accept an ExperienceModel instance and internally call a new
        // ExperienceFaqModel for FAQ CRUD). Expose both the class and singleton.
        ExperienceFaqModel: GenericMockModel,
        experienceFaqModel: new GenericMockModel(),

        // HOS-3775: the notifications chain reads this constant of the outbox
        // `last_error` vocabulary at module scope. Keep the values in sync with
        // `packages/db/src/schemas/email-outbox/email_outbox.dbschema.ts`.
        OUTBOX_LAST_ERROR_MARKERS: {
            HARD_BOUNCE: 'undeliverable:hard_bounce',
            RETRIES_EXHAUSTED: 'undeliverable:retries_exhausted',
            ACCOUNT_DELETED: 'suppressed:account_deleted',
            OPT_OUT: 'suppressed:opt_out',
            DAILY_CAP: 'suppressed:daily_cap',
            RECIPIENT_NOT_ALLOWLISTED: 'suppressed:recipient_not_allowlisted',
            OBSOLETE: 'suppressed:obsolete'
        },
        // HOS-3775 / HOS-3783 / HOS-3771: the mail delivery notice model, bound
        // at module scope by the webhook route and its job.
        mailDeliveryEventModel: new GenericMockModel(),
        // HOS-3771: the outgoing-mail list model.
        outgoingMailModel: new GenericMockModel()
    };
}
