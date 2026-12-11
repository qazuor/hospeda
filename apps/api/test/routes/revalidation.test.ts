/**
 * Integration Tests for Revalidation Admin API Endpoints
 *
 * Tests all eight endpoints mounted at /api/v1/admin/revalidation:
 *
 *   POST   /revalidate/manual   — trigger manual cache-tag revalidation, or a whole-zone purge
 *   POST   /revalidate/entity   — trigger entity-instance revalidation
 *   POST   /revalidate/type     — trigger full entity-type revalidation
 *   GET    /config              — list all revalidation configs
 *   PATCH  /config/:id          — update a single config
 *   GET    /logs                — paginated revalidation log listing
 *   GET    /stats               — aggregated statistics
 *   GET    /health              — revalidation service health check
 *
 * Strategy: `app.request()` integration tests against the full Hono app stack,
 * with `getRevalidationService`, `RevalidationConfigModel`,
 * `RevalidationLogModel`, and `RevalidationStatsService` mocked to avoid real
 * DB/network calls.  The global setup in `test/setup.ts` provides the
 * `@repo/db` mock and `@repo/logger` mock automatically.
 *
 * @module test/routes/revalidation
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Mock @repo/service-core — expose getRevalidationService as a controllable stub
// ---------------------------------------------------------------------------

const mockRevalidateService = {
    revalidateTags: vi.fn().mockResolvedValue([]),
    revalidateByEntityType: vi.fn().mockResolvedValue([]),
    // `purgeEverything` now purges the deployment catch-all tag, not the zone,
    // so the target it reports is a namespaced tag (HOS-369).
    purgeEverything: vi.fn().mockResolvedValue({
        target: 'test:all',
        success: true,
        durationMs: 5
    }),
    getEnvironmentFlushTarget: vi.fn().mockReturnValue('test:all'),
    // `null` selects the type-level fallback of POST /revalidate/entity; a test that
    // needs the resolver branch installs one.
    getEntityResolver: vi.fn().mockReturnValue(null),
    getAdapterName: vi.fn().mockReturnValue('CloudflareRevalidationAdapter')
};

vi.mock('@repo/service-core', async (importOriginal) => {
    // SPEC-169 harness fix: this test only needs to control getRevalidationService. It used to
    // rebuild the entire @repo/service-core service list by hand, which drifted out of date —
    // StatsService, then ModerationAggregationService, then PlatformSettingsService were each
    // added to @repo/service-core and (since they are imported eagerly at route registration)
    // broke route-test collection one missing service at a time. Spreading the real module keeps
    // every service present automatically; only getRevalidationService is overridden. The real
    // services resolve their DB access through the globally-mocked @repo/db (see test/setup.ts).
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        getRevalidationService: vi.fn(() => mockRevalidateService),
        // The route builds the stats service itself, so it is replaced here (the old
        // mock of `src/services/revalidation-stats.service` pointed at a file that no
        // longer exists and never took effect).
        RevalidationStatsService: vi.fn(function () {
            return { getStats: mockGetStats };
        })
    };
});

// ---------------------------------------------------------------------------
// Mock RevalidationConfigModel and RevalidationLogModel from @repo/db
// The global db mock does not include these models, so we override the full
// module here.  We reuse createDbMock() for the low-level db client but add
// the two model classes on top.
// ---------------------------------------------------------------------------

/** Stable ids shared by the mock rows and the requests. */
const CONFIG_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

const mockConfigItems = [
    {
        id: CONFIG_ID,
        entityType: 'accommodation',
        autoRevalidateOnChange: true,
        cronIntervalMinutes: 60,
        debounceSeconds: 5,
        enabled: true,
        createdAt: new Date('2025-01-01T00:00:00Z'),
        updatedAt: new Date('2025-01-01T00:00:00Z')
    }
];

const mockLogItems = [
    {
        id: '44444444-4444-4444-8444-444444444444',
        target: 'accom-hotel-abc',
        entityType: 'accommodation',
        entityId: 'acc-001',
        trigger: 'manual',
        status: 'success',
        durationMs: 123,
        createdAt: new Date('2025-01-01T00:00:00Z')
    }
];

const mockConfigModel = {
    findAll: vi.fn().mockResolvedValue({ items: mockConfigItems, total: 1 }),
    findById: vi.fn().mockResolvedValue(mockConfigItems[0]),
    update: vi.fn().mockResolvedValue(mockConfigItems[0])
};

const mockLogModel = {
    findWithFilters: vi.fn().mockResolvedValue({ items: mockLogItems, total: 1 })
};

vi.mock('@repo/db', async () => {
    const { createDbMock } = await import('../helpers/mocks/db-mock');
    const base = createDbMock();
    return {
        ...base,
        RevalidationConfigModel: vi.fn(function () {
            return mockConfigModel;
        }),
        RevalidationLogModel: vi.fn(function () {
            return mockLogModel;
        }),
        // Ensure revalidationLog table stub exists for RevalidationStatsService
        revalidationLog: {
            status: 'status',
            entityType: 'entity_type',
            trigger: 'trigger',
            durationMs: 'duration_ms',
            createdAt: 'created_at'
        }
    };
});

// ---------------------------------------------------------------------------
// Stats fixture — returned by the mocked RevalidationStatsService (see the service-core mock)
// ---------------------------------------------------------------------------

const mockGetStats = vi.fn();

const mockStats = {
    totalRevalidations: 42,
    successRate: 0.95,
    avgDurationMs: 120,
    lastRevalidation: new Date('2025-06-01T10:00:00Z'),
    byEntityType: { accommodation: 30, destination: 12 },
    byTrigger: { manual: 10, webhook: 32 }
};

// ---------------------------------------------------------------------------
// Imports — after all mocks are registered
// ---------------------------------------------------------------------------

import { getRevalidationService } from '@repo/service-core';
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

// ---------------------------------------------------------------------------
// Test constants and request helpers
// ---------------------------------------------------------------------------

const BASE = '/api/v1/admin/revalidation';

/** `user-agent` is mandatory: `validationMiddleware` answers 400 before auth without it. */
const UA = { 'user-agent': 'vitest' } as const;

/**
 * Mock-actor headers. Admin routes need `access.apiAdmin` before their own
 * permission is evaluated.
 */
const actor = (permissions: readonly string[]): Record<string, string> => ({
    ...UA,
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify(['access.apiAdmin', ...permissions])
});

const TRIGGER = actor(['revalidation.trigger']);
const CONFIG_VIEW = actor(['revalidation.config.view']);
const CONFIG_EDIT = actor(['revalidation.config.edit']);
const LOG_VIEW = actor(['revalidation.log.view']);
/** Admin access only: no revalidation permission at all. */
const NO_REVALIDATION_PERMISSION = actor([]);

const send = (
    app: AppOpenAPI,
    {
        method,
        path,
        headers,
        body
    }: {
        readonly method: 'GET' | 'POST' | 'PATCH';
        readonly path: string;
        readonly headers: Record<string, string>;
        readonly body?: unknown;
    }
) =>
    app.request(`${BASE}${path}`, {
        method,
        headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('Revalidation Admin API — /api/v1/admin/revalidation', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();

        // Restore defaults after any test overrides
        (getRevalidationService as ReturnType<typeof vi.fn>).mockReturnValue(mockRevalidateService);
        mockRevalidateService.revalidateTags.mockResolvedValue([]);
        mockRevalidateService.revalidateByEntityType.mockResolvedValue([]);
        mockRevalidateService.purgeEverything.mockResolvedValue({
            target: 'test:all',
            success: true,
            durationMs: 5
        });
        mockRevalidateService.getEnvironmentFlushTarget.mockReturnValue('test:all');
        mockRevalidateService.getEntityResolver.mockReturnValue(null);
        mockRevalidateService.getAdapterName.mockReturnValue('CloudflareRevalidationAdapter');
        mockConfigModel.findAll.mockResolvedValue({ items: mockConfigItems, total: 1 });
        mockConfigModel.findById.mockResolvedValue(mockConfigItems[0]);
        mockConfigModel.update.mockResolvedValue(mockConfigItems[0]);
        mockLogModel.findWithFilters.mockResolvedValue({ items: mockLogItems, total: 1 });
        mockGetStats.mockResolvedValue(mockStats);
    });

    // =========================================================================
    // Authentication and authorization — every endpoint
    // =========================================================================

    describe('authentication and authorization', () => {
        const endpoints: ReadonlyArray<{
            readonly label: string;
            readonly method: 'POST' | 'GET' | 'PATCH';
            readonly path: string;
            readonly body?: unknown;
            /** `true` when the route declares a permission (`/health` declares none). */
            readonly permissioned: boolean;
        }> = [
            {
                label: 'POST /revalidate/manual',
                method: 'POST',
                path: '/revalidate/manual',
                body: { tags: ['accom-test'] },
                permissioned: true
            },
            {
                label: 'POST /revalidate/entity',
                method: 'POST',
                path: '/revalidate/entity',
                body: { entityType: 'accommodation', entityId: 'acc-1' },
                permissioned: true
            },
            {
                label: 'POST /revalidate/type',
                method: 'POST',
                path: '/revalidate/type',
                body: { entityType: 'accommodation' },
                permissioned: true
            },
            { label: 'GET /config', method: 'GET', path: '/config', permissioned: true },
            {
                label: 'PATCH /config/:id',
                method: 'PATCH',
                path: `/config/${CONFIG_ID}`,
                body: { enabled: true },
                permissioned: true
            },
            { label: 'GET /logs', method: 'GET', path: '/logs', permissioned: true },
            { label: 'GET /stats', method: 'GET', path: '/stats', permissioned: true },
            { label: 'GET /health', method: 'GET', path: '/health', permissioned: false }
        ];

        for (const { label, method, path, body, permissioned } of endpoints) {
            it(`${label} answers 401 UNAUTHORIZED without credentials`, async () => {
                const res = await send(app, { method, path, headers: UA, body });

                expect(res.status).toBe(401);
                const json = await res.json();
                expect(json.success).toBe(false);
                expect(json.error.code).toBe('UNAUTHORIZED');
            });

            it(`${label} answers 403 FORBIDDEN to a signed-in non-admin (any bearer token)`, async () => {
                // Under the test auth middleware any `Bearer <x>` is a regular USER session,
                // which the admin gate refuses (it has authenticated, so not 401).
                const res = await send(app, {
                    method,
                    path,
                    headers: { ...UA, authorization: 'Bearer any-token-value' },
                    body
                });

                expect(res.status).toBe(403);
                const json = await res.json();
                expect(json.success).toBe(false);
                expect(json.error.code).toBe('FORBIDDEN');
            });

            if (permissioned) {
                it(`${label} answers 403 FORBIDDEN to an admin without the permission`, async () => {
                    const res = await send(app, {
                        method,
                        path,
                        headers: NO_REVALIDATION_PERMISSION,
                        body
                    });

                    expect(res.status).toBe(403);
                    const json = await res.json();
                    expect(json.success).toBe(false);
                    expect(json.error.code).toBe('FORBIDDEN');
                });
            } else {
                it(`${label} needs admin access only: no revalidation permission is required`, async () => {
                    const res = await send(app, {
                        method,
                        path,
                        headers: NO_REVALIDATION_PERMISSION,
                        body
                    });

                    expect(res.status).toBe(200);
                });
            }
        }

        it('does not let one revalidation permission stand in for another', async () => {
            // REVALIDATION_CONFIG_VIEW opens /config, not the trigger routes.
            const res = await send(app, {
                method: 'POST',
                path: '/revalidate/type',
                headers: CONFIG_VIEW,
                body: { entityType: 'accommodation' }
            });

            expect(res.status).toBe(403);
            expect(mockRevalidateService.revalidateByEntityType).not.toHaveBeenCalled();
        });

        it('answers 403 before validating the body', async () => {
            const res = await send(app, {
                method: 'POST',
                path: '/revalidate/manual',
                headers: NO_REVALIDATION_PERMISSION,
                body: { tags: [] }
            });

            expect(res.status).toBe(403);
        });
    });

    // =========================================================================
    // POST /revalidate/manual
    // =========================================================================

    describe('POST /revalidate/manual', () => {
        const manual = (body: unknown) =>
            send(app, { method: 'POST', path: '/revalidate/manual', headers: TRIGGER, body });

        describe('Input validation', () => {
            it.each([
                ['neither tags nor purgeEverything', { reason: 'test' }],
                ['an empty tags array', { tags: [] }],
                [
                    'a tag with a comma (cannot round-trip the Cache-Tag header)',
                    { tags: ['bad,tag'] }
                ],
                ['purgeEverything: false', { purgeEverything: false }],
                [
                    'tags and purgeEverything together (the shapes are exclusive)',
                    {
                        tags: ['accom-test'],
                        purgeEverything: true
                    }
                ],
                ['more than 100 tags', { tags: Array.from({ length: 101 }, (_, i) => `tag-${i}`) }]
            ])('answers 400 VALIDATION_ERROR for %s', async (_label, body) => {
                const res = await manual(body);

                expect(res.status).toBe(400);
                const json = await res.json();
                expect(json.success).toBe(false);
                expect(json.error.code).toBe('VALIDATION_ERROR');
                expect(mockRevalidateService.revalidateTags).not.toHaveBeenCalled();
                expect(mockRevalidateService.purgeEverything).not.toHaveBeenCalled();
            });
        });

        describe('Service not initialized', () => {
            it('answers 201 with a failure body listing the requested tags', async () => {
                (getRevalidationService as ReturnType<typeof vi.fn>).mockReturnValue(null);

                const res = await manual({ tags: ['accom-test'] });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.revalidated).toEqual([]);
                expect(data.failed).toEqual(['accom-test']);
                expect(data.duration).toBe(0);
            });

            it('reports the environment flush as unresolved, not as the whole zone', async () => {
                (getRevalidationService as ReturnType<typeof vi.fn>).mockReturnValue(null);

                const res = await manual({ purgeEverything: true });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.revalidated).toEqual([]);
                expect(data.failed).toEqual(['unresolved']);
                expect(data.failed).not.toContain('*');
            });
        });

        describe('Success path', () => {
            it('answers 201 with the revalidated tags', async () => {
                mockRevalidateService.revalidateTags.mockResolvedValue([
                    { target: 'accom-hotel-abc', success: true, durationMs: 5 },
                    { target: 'list-accom', success: true, durationMs: 5 }
                ]);

                const res = await manual({
                    tags: ['accom-hotel-abc', 'list-accom'],
                    reason: 'admin update'
                });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(true);
                expect(data.revalidated).toEqual(['accom-hotel-abc', 'list-accom']);
                expect(data.failed).toEqual([]);
                expect(typeof data.duration).toBe('number');
            });

            it('calls revalidateTags with the provided tags and the acting admin', async () => {
                const tags = ['accom-hotel-abc'];

                const res = await manual({ tags });

                expect(res.status).toBe(201);
                expect(mockRevalidateService.revalidateTags).toHaveBeenCalledWith({
                    tags,
                    triggeredBy: ACTOR_ID,
                    reason: undefined,
                    trigger: 'manual',
                    entityType: 'manual'
                });
            });

            it('reports a partially failed purge as success: false with the failing target', async () => {
                mockRevalidateService.revalidateTags.mockResolvedValue([
                    { target: 'accom-ok', success: true, durationMs: 5 },
                    { target: 'accom-bad', success: false, durationMs: 5 }
                ]);

                const res = await manual({ tags: ['accom-ok', 'accom-bad'] });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.revalidated).toEqual(['accom-ok']);
                expect(data.failed).toEqual(['accom-bad']);
            });

            it('answers 201 with a failure body when revalidateTags throws', async () => {
                mockRevalidateService.revalidateTags.mockRejectedValue(new Error('Network error'));

                const res = await manual({ tags: ['accom-hotel-abc'] });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.revalidated).toEqual([]);
                expect(data.failed).toEqual(['accom-hotel-abc']);
            });
        });

        // purgeEverything: the environment-flush branch must be reachable ONLY via an
        // explicit `purgeEverything: true` flag, never as a fallback.
        describe('purgeEverything', () => {
            it('routes to service.purgeEverything and never calls revalidateTags', async () => {
                const res = await manual({
                    purgeEverything: true,
                    reason: 'deploy invalidated every asset'
                });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(true);
                // The flush addresses this deployment's catch-all tag, never the
                // zone-wide `*` (HOS-369).
                expect(data.revalidated).toEqual(['test:all']);
                expect(data.failed).toEqual([]);
                expect(mockRevalidateService.purgeEverything).toHaveBeenCalledWith({
                    reason: 'deploy invalidated every asset',
                    triggeredBy: ACTOR_ID
                });
                expect(mockRevalidateService.revalidateTags).not.toHaveBeenCalled();
            });

            it('a tags-only body never calls service.purgeEverything', async () => {
                const res = await manual({ tags: ['accom-hotel-abc'] });

                expect(res.status).toBe(201);
                expect(mockRevalidateService.purgeEverything).not.toHaveBeenCalled();
                expect(mockRevalidateService.revalidateTags).toHaveBeenCalledTimes(1);
            });

            it('reports the flush target as failed when the purge itself fails', async () => {
                mockRevalidateService.purgeEverything.mockResolvedValue({
                    target: 'test:all',
                    success: false,
                    durationMs: 5
                });

                const res = await manual({ purgeEverything: true });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.revalidated).toEqual([]);
                expect(data.failed).toEqual(['test:all']);
            });

            it('names the flush target against the failure when purgeEverything throws', async () => {
                mockRevalidateService.purgeEverything.mockRejectedValue(new Error('boom'));

                const res = await manual({ purgeEverything: true });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.failed).toEqual(['test:all']);
            });
        });
    });

    // =========================================================================
    // POST /revalidate/entity
    // =========================================================================

    describe('POST /revalidate/entity', () => {
        const entity = (body: unknown) =>
            send(app, { method: 'POST', path: '/revalidate/entity', headers: TRIGGER, body });

        describe('Input validation', () => {
            it.each([
                [
                    'an invalid entityType',
                    { entityType: 'invalid_entity_type', entityId: 'some-id' }
                ],
                ['a missing entityId', { entityType: 'accommodation' }],
                ['an empty entityId', { entityType: 'accommodation', entityId: '' }]
            ])('answers 400 VALIDATION_ERROR for %s', async (_label, body) => {
                const res = await entity(body);

                expect(res.status).toBe(400);
                const json = await res.json();
                expect(json.success).toBe(false);
                expect(json.error.code).toBe('VALIDATION_ERROR');
                expect(mockRevalidateService.revalidateByEntityType).not.toHaveBeenCalled();
            });
        });

        describe('Valid entityType enum values', () => {
            it.each([
                'accommodation',
                'destination',
                'event',
                'post',
                'accommodation_review',
                'destination_review',
                'tag',
                'amenity'
            ])('accepts entityType "%s" and answers 201', async (entityType) => {
                const res = await entity({ entityType, entityId: 'some-id-123' });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(true);
                expect(data.revalidated).toEqual([entityType]);
            });
        });

        describe('Service not initialized', () => {
            it('answers 201 with a failure body naming the entity type', async () => {
                (getRevalidationService as ReturnType<typeof vi.fn>).mockReturnValue(null);

                const res = await entity({ entityType: 'accommodation', entityId: 'acc-001' });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.failed).toEqual(['accommodation']);
                expect(data.duration).toBe(0);
            });
        });

        describe('Success path', () => {
            it('falls back to type-level revalidation when no resolver is configured', async () => {
                const res = await entity({ entityType: 'accommodation', entityId: 'acc-001' });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(true);
                expect(data.revalidated).toEqual(['accommodation']);
                expect(data.failed).toEqual([]);
                expect(typeof data.duration).toBe('number');
                expect(mockRevalidateService.revalidateByEntityType).toHaveBeenCalledWith({
                    entityType: 'accommodation',
                    trigger: 'manual'
                });
            });

            it('revalidates the tags of the resolved entity when a resolver is configured', async () => {
                const resolveById = vi.fn().mockResolvedValue({
                    entityType: 'accommodation',
                    id: 'acc-001',
                    slug: 'cabana-del-rio'
                });
                mockRevalidateService.getEntityResolver.mockReturnValue({ resolveById });
                mockRevalidateService.revalidateTags.mockResolvedValue([
                    { target: 'accom-cabana-del-rio', success: true, durationMs: 5 }
                ]);

                const res = await entity({
                    entityType: 'accommodation',
                    entityId: 'acc-001',
                    reason: 'edited by hand'
                });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(true);
                expect(data.revalidated).toEqual(['accom-cabana-del-rio']);
                expect(resolveById).toHaveBeenCalledWith({
                    entityType: 'accommodation',
                    entityId: 'acc-001'
                });
                expect(mockRevalidateService.revalidateTags).toHaveBeenCalledWith(
                    expect.objectContaining({
                        tags: expect.arrayContaining(['accom-cabana-del-rio', 'list-accom']),
                        triggeredBy: ACTOR_ID,
                        reason: 'edited by hand',
                        trigger: 'manual',
                        entityType: 'accommodation'
                    })
                );
                expect(mockRevalidateService.revalidateByEntityType).not.toHaveBeenCalled();
            });

            it('answers 404 NOT_FOUND when the resolver cannot find the entity', async () => {
                mockRevalidateService.getEntityResolver.mockReturnValue({
                    resolveById: vi.fn().mockResolvedValue(null)
                });

                const res = await entity({ entityType: 'accommodation', entityId: 'missing' });

                expect(res.status).toBe(404);
                const json = await res.json();
                expect(json.code).toBe('NOT_FOUND');
                expect(mockRevalidateService.revalidateTags).not.toHaveBeenCalled();
            });

            it('answers 201 with a failure body when the type-level fallback throws', async () => {
                mockRevalidateService.revalidateByEntityType.mockRejectedValue(new Error('boom'));

                const res = await entity({ entityType: 'accommodation', entityId: 'acc-001' });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.failed).toEqual(['accommodation']);
            });
        });
    });

    // =========================================================================
    // POST /revalidate/type
    // =========================================================================

    describe('POST /revalidate/type', () => {
        const type = (body: unknown) =>
            send(app, { method: 'POST', path: '/revalidate/type', headers: TRIGGER, body });

        describe('Input validation', () => {
            it.each([
                ['a missing entityType', {}],
                ['an invalid entityType', { entityType: 'not_a_valid_type' }]
            ])('answers 400 VALIDATION_ERROR for %s', async (_label, body) => {
                const res = await type(body);

                expect(res.status).toBe(400);
                const json = await res.json();
                expect(json.success).toBe(false);
                expect(json.error.code).toBe('VALIDATION_ERROR');
                expect(mockRevalidateService.revalidateByEntityType).not.toHaveBeenCalled();
            });
        });

        describe('Service not initialized', () => {
            it('answers 201 with a failure body naming the entity type', async () => {
                (getRevalidationService as ReturnType<typeof vi.fn>).mockReturnValue(null);

                const res = await type({ entityType: 'destination' });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.failed).toEqual(['destination']);
                expect(data.duration).toBe(0);
            });
        });

        describe('Success path', () => {
            it('answers 201 and calls revalidateByEntityType', async () => {
                const res = await type({ entityType: 'destination' });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(true);
                expect(data.revalidated).toEqual(['destination']);
                expect(data.failed).toEqual([]);
                expect(mockRevalidateService.revalidateByEntityType).toHaveBeenCalledWith({
                    entityType: 'destination',
                    trigger: 'manual'
                });
            });

            it('answers 201 with a failure body when revalidateByEntityType throws', async () => {
                mockRevalidateService.revalidateByEntityType.mockRejectedValue(new Error('boom'));

                const res = await type({ entityType: 'destination' });

                expect(res.status).toBe(201);
                const { data } = await res.json();
                expect(data.success).toBe(false);
                expect(data.revalidated).toEqual([]);
                expect(data.failed).toEqual(['destination']);
            });
        });
    });

    // =========================================================================
    // GET /config
    // =========================================================================

    describe('GET /config', () => {
        it('answers 200 with the configuration rows', async () => {
            const res = await send(app, { method: 'GET', path: '/config', headers: CONFIG_VIEW });

            expect(res.status).toBe(200);
            const json = await res.json();
            expect(json.success).toBe(true);
            expect(Array.isArray(json.data)).toBe(true);
            expect(json.data).toHaveLength(1);
            expect(json.data[0]).toMatchObject({
                id: CONFIG_ID,
                entityType: 'accommodation',
                autoRevalidateOnChange: true,
                cronIntervalMinutes: 60,
                debounceSeconds: 5,
                enabled: true
            });
        });

        it('answers 200 with an empty list when no config exists', async () => {
            mockConfigModel.findAll.mockResolvedValue({ items: [], total: 0 });

            const res = await send(app, { method: 'GET', path: '/config', headers: CONFIG_VIEW });

            expect(res.status).toBe(200);
            expect((await res.json()).data).toEqual([]);
        });
    });

    // =========================================================================
    // PATCH /config/:id
    // =========================================================================

    describe('PATCH /config/:id', () => {
        const patch = (id: string, body: unknown, headers = CONFIG_EDIT) =>
            send(app, { method: 'PATCH', path: `/config/${id}`, headers, body });

        it('answers 400 VALIDATION_ERROR when the id is not a UUID', async () => {
            const res = await patch('not-a-uuid', { enabled: true });

            expect(res.status).toBe(400);
            expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
            expect(mockConfigModel.update).not.toHaveBeenCalled();
        });

        it.each([
            ['cronIntervalMinutes below 1', { cronIntervalMinutes: 0 }],
            ['debounceSeconds above 300', { debounceSeconds: 301 }],
            ['enabled that is not a boolean', { enabled: 'yes' }]
        ])('answers 400 VALIDATION_ERROR for %s', async (_label, body) => {
            const res = await patch(CONFIG_ID, body);

            expect(res.status).toBe(400);
            expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
            expect(mockConfigModel.update).not.toHaveBeenCalled();
        });

        it('answers 404 NOT_FOUND when the config does not exist', async () => {
            mockConfigModel.findById.mockResolvedValue(null);

            const res = await patch(CONFIG_ID, { enabled: false });

            expect(res.status).toBe(404);
            expect((await res.json()).code).toBe('NOT_FOUND');
            expect(mockConfigModel.update).not.toHaveBeenCalled();
        });

        it('answers 200 with the updated config and forwards only the sent fields', async () => {
            const updated = { ...mockConfigItems[0], enabled: false, debounceSeconds: 30 };
            mockConfigModel.update.mockResolvedValue(updated);

            const res = await patch(CONFIG_ID, { enabled: false, debounceSeconds: 30 });

            expect(res.status).toBe(200);
            const json = await res.json();
            expect(json.success).toBe(true);
            expect(json.data).toMatchObject({
                id: CONFIG_ID,
                enabled: false,
                debounceSeconds: 30
            });
            expect(mockConfigModel.update).toHaveBeenCalledWith(
                { id: CONFIG_ID },
                { enabled: false, debounceSeconds: 30 }
            );
        });

        it('does not let the view permission edit', async () => {
            const res = await patch(CONFIG_ID, { enabled: false }, CONFIG_VIEW);

            expect(res.status).toBe(403);
            expect(mockConfigModel.update).not.toHaveBeenCalled();
        });
    });

    // =========================================================================
    // GET /logs
    // =========================================================================

    describe('GET /logs', () => {
        const logs = (query = '', headers = LOG_VIEW) =>
            send(app, { method: 'GET', path: `/logs${query}`, headers });

        it('answers 200 with { data, total } and the default pagination', async () => {
            const res = await logs();

            expect(res.status).toBe(200);
            const json = await res.json();
            expect(json.success).toBe(true);
            expect(json.data.total).toBe(1);
            expect(json.data.data).toHaveLength(1);
            expect(json.data.data[0]).toMatchObject({
                target: 'accom-hotel-abc',
                entityType: 'accommodation',
                trigger: 'manual',
                status: 'success'
            });
            expect(mockLogModel.findWithFilters).toHaveBeenCalledWith(
                {},
                { page: 1, pageSize: 50 }
            );
        });

        it('forwards the entityType, entityId, trigger, status and target filters', async () => {
            const res = await logs(
                '?entityType=accommodation&entityId=acc-001&trigger=manual&status=success&target=accom'
            );

            expect(res.status).toBe(200);
            expect(mockLogModel.findWithFilters).toHaveBeenCalledWith(
                {
                    entityType: 'accommodation',
                    entityId: 'acc-001',
                    trigger: 'manual',
                    status: 'success',
                    target: 'accom'
                },
                { page: 1, pageSize: 50 }
            );
        });

        it('forwards pagination and the date range as typed values', async () => {
            const res = await logs(
                '?page=2&pageSize=10&fromDate=2024-01-01T00:00:00Z&toDate=2024-12-31T23:59:59Z'
            );

            expect(res.status).toBe(200);
            expect(mockLogModel.findWithFilters).toHaveBeenCalledWith(
                {
                    fromDate: new Date('2024-01-01T00:00:00Z'),
                    toDate: new Date('2024-12-31T23:59:59Z')
                },
                { page: 2, pageSize: 10 }
            );
        });

        it.each([
            ['an unknown trigger', '?trigger=bogus'],
            ['an unknown status', '?status=bogus'],
            ['pageSize above 100', '?pageSize=101'],
            ['page 0', '?page=0'],
            ['an unparseable date', '?fromDate=not-a-date']
        ])('answers 400 VALIDATION_ERROR for %s', async (_label, query) => {
            const res = await logs(query);

            expect(res.status).toBe(400);
            expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
            expect(mockLogModel.findWithFilters).not.toHaveBeenCalled();
        });
    });

    // =========================================================================
    // GET /stats
    // =========================================================================

    describe('GET /stats', () => {
        it('answers 200 with the aggregated statistics', async () => {
            const res = await send(app, { method: 'GET', path: '/stats', headers: CONFIG_VIEW });

            expect(res.status).toBe(200);
            const json = await res.json();
            expect(json.success).toBe(true);
            expect(json.data).toMatchObject({
                totalRevalidations: 42,
                successRate: 0.95,
                avgDurationMs: 120,
                byEntityType: { accommodation: 30, destination: 12 },
                byTrigger: { manual: 10, webhook: 32 }
            });
            expect(json.data.lastRevalidation).toBe('2025-06-01T10:00:00.000Z');
        });

        it('is gated by the config-view permission, not the log-view one', async () => {
            const res = await send(app, { method: 'GET', path: '/stats', headers: LOG_VIEW });

            expect(res.status).toBe(403);
            expect(mockGetStats).not.toHaveBeenCalled();
        });
    });

    // =========================================================================
    // GET /health
    // =========================================================================

    describe('GET /health', () => {
        const health = () =>
            send(app, { method: 'GET', path: '/health', headers: NO_REVALIDATION_PERMISSION });

        it('answers 200 operational with an active adapter when the service is initialized', async () => {
            const res = await health();

            expect(res.status).toBe(200);
            expect(res.headers.get('content-type')).toContain('application/json');
            const json = await res.json();
            expect(json.success).toBe(true);
            expect(json.data).toMatchObject({
                status: 'operational',
                adapter: 'active',
                environmentFlushTarget: 'test:all'
            });
            expect(typeof json.data.latencyMs).toBe('number');
        });

        it('reports adapter "none" when the service holds the no-op adapter', async () => {
            mockRevalidateService.getAdapterName.mockReturnValue('NoOpRevalidationAdapter');

            const res = await health();

            expect(res.status).toBe(200);
            const { data } = await res.json();
            expect(data.status).toBe('operational');
            expect(data.adapter).toBe('none');
        });

        it('reports not_initialized with an unresolved flush target when the service is null', async () => {
            (getRevalidationService as ReturnType<typeof vi.fn>).mockReturnValue(null);

            const res = await health();

            expect(res.status).toBe(200);
            const { data } = await res.json();
            expect(data).toMatchObject({
                status: 'not_initialized',
                adapter: 'none',
                environmentFlushTarget: 'unresolved'
            });
        });

        it('reports degraded (still 200) when the service cannot name its flush target', async () => {
            mockRevalidateService.getEnvironmentFlushTarget.mockImplementation(() => {
                throw new Error('namespace unresolved');
            });

            const res = await health();

            expect(res.status).toBe(200);
            const { data } = await res.json();
            expect(data).toMatchObject({
                status: 'degraded',
                adapter: 'active',
                environmentFlushTarget: 'unresolved',
                error: 'namespace unresolved'
            });
        });

        it('never fires a real purge', async () => {
            await health();

            expect(mockRevalidateService.purgeEverything).not.toHaveBeenCalled();
            expect(mockRevalidateService.revalidateTags).not.toHaveBeenCalled();
        });
    });
});
