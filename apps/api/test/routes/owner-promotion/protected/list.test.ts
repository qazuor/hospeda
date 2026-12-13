/**
 * T-301: Unit/integration tests for
 * GET /api/v1/protected/owner-promotions (list own owner-promotions)
 *
 * Covers:
 *   - Route registration (not 404)
 *   - Authentication (401 for guests)
 *   - Owner-scope isolation (service receives ownerId = actor.id, not a client param)
 *   - All lifecycle states are returned (no ACTIVE-only filter)
 *   - Pagination query params accepted without errors
 *   - Unknown query params rejected (400)
 *   - Response shape (success + data + pagination)
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/protected/owner-promotions';

// ---------------------------------------------------------------------------
// Spy on OwnerPromotionService.prototype.list to capture what where-clause
// the route passes, without making real DB calls.
// ---------------------------------------------------------------------------

const listCaptures: Array<Record<string, unknown>> = [];

vi.mock('@repo/service-core', async (importOriginal) => {
    const orig = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...orig,
        OwnerPromotionService: class MockOwnerPromotionService extends orig.OwnerPromotionService {
            // biome-ignore lint/complexity/noUselessConstructor: need to call super
            constructor(...args: ConstructorParameters<typeof orig.OwnerPromotionService>) {
                super(...args);
            }

            override async list(
                actor: Parameters<typeof orig.OwnerPromotionService.prototype.list>[0],
                options: Parameters<typeof orig.OwnerPromotionService.prototype.list>[1]
            ): ReturnType<typeof orig.OwnerPromotionService.prototype.list> {
                listCaptures.push({ actor, options });
                return {
                    data: { items: [], total: 0 },
                    error: undefined
                } as Awaited<ReturnType<typeof orig.OwnerPromotionService.prototype.list>>;
            }
        }
    };
});

const OWNER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ATTACKER_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

/** Headers every request needs to get past `validationMiddleware`. */
const BASE_HEADERS = { 'user-agent': 'vitest', accept: 'application/json' } as const;

/** Mock-actor headers of an owner holding `OWNER_PROMOTION_VIEW_OWN`. */
const ownerHeaders = {
    ...BASE_HEADERS,
    'x-mock-actor-role': RoleEnum.HOST,
    'x-mock-actor-id': OWNER_ID,
    'x-mock-actor-permissions': JSON.stringify([
        PermissionEnum.ACCESS_API_PUBLIC,
        PermissionEnum.ACCESS_API_PRIVATE,
        PermissionEnum.OWNER_PROMOTION_VIEW_OWN
    ])
};

/** The `where` clause the route passed to the service on its first call. */
const capturedWhere = (): Record<string, unknown> => {
    const options = listCaptures[0]?.options as Record<string, unknown> | undefined;
    return options?.where as Record<string, unknown>;
};

describe('GET /api/v1/protected/owner-promotions — list own promotions (T-301)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        listCaptures.length = 0;
    });

    const get = (path: string, headers: Record<string, string>) =>
        app.request(path, { method: 'GET', headers });

    describe('Route Registration', () => {
        it('is registered: a guest reaches the auth gate (401), not the router (404)', async () => {
            const res = await get(BASE, BASE_HEADERS);
            expect(res.status).toBe(401);
        });

        it('should return JSON content-type', async () => {
            const res = await get(BASE, BASE_HEADERS);
            expect(res.headers.get('content-type') ?? '').toContain('application/json');
        });
    });

    describe('Authentication', () => {
        it('should return 401 for guest actor (no auth headers)', async () => {
            const res = await get(BASE, BASE_HEADERS);
            expect(res.status).toBe(401);
            expect(listCaptures).toHaveLength(0);
        });

        it('should return 401 when x-mock-actor-role is GUEST', async () => {
            const res = await get(BASE, { ...BASE_HEADERS, 'x-mock-actor-role': 'GUEST' });
            expect(res.status).toBe(401);
            expect(listCaptures).toHaveLength(0);
        });

        it('should return 403 for an actor without OWNER_PROMOTION_VIEW_OWN', async () => {
            const res = await get(BASE, {
                ...ownerHeaders,
                'x-mock-actor-permissions': JSON.stringify([PermissionEnum.ACCESS_API_PRIVATE])
            });
            expect(res.status).toBe(403);
            expect(listCaptures).toHaveLength(0);
        });

        it('should answer 200 for an authenticated owner', async () => {
            const res = await get(BASE, ownerHeaders);
            expect(res.status).toBe(200);
            expect(listCaptures).toHaveLength(1);
        });
    });

    describe('Owner-scope isolation', () => {
        it('should pass actor.id as ownerId in where clause (not a client param)', async () => {
            const res = await get(BASE, ownerHeaders);

            expect(res.status).toBe(200);
            expect(capturedWhere().ownerId).toBe(OWNER_ID);
            // HOS-2270: only accommodation promotions go through this door.
            expect(capturedWhere().entityType).toBe('accommodation');
        });

        it('should reject a client-supplied ownerId query param (unknown params are 400)', async () => {
            const res = await get(`${BASE}?ownerId=${ATTACKER_ID}`, ownerHeaders);

            expect(res.status).toBe(400);
            expect(listCaptures).toHaveLength(0);
        });
    });

    describe('Lifecycle state coverage', () => {
        it('should pass no lifecycleState filter when none is specified (all states)', async () => {
            const res = await get(BASE, ownerHeaders);

            expect(res.status).toBe(200);
            // No lifecycleState filter means ALL states are returned (DRAFT, ACTIVE, ARCHIVED)
            expect(capturedWhere().lifecycleState).toBeUndefined();
        });

        it.each([
            'DRAFT',
            'ACTIVE',
            'ARCHIVED'
        ])('should forward %s lifecycleState filter when provided', async (state) => {
            const res = await get(`${BASE}?lifecycleState=${state}`, ownerHeaders);

            expect(res.status).toBe(200);
            expect(capturedWhere().lifecycleState).toBe(state);
        });

        it('should reject invalid lifecycleState value', async () => {
            const res = await get(`${BASE}?lifecycleState=INVALID_STATE`, ownerHeaders);

            expect(res.status).toBe(400);
            expect(listCaptures).toHaveLength(0);
        });
    });

    describe('Pagination', () => {
        it('should accept page and pageSize query params and forward them', async () => {
            const res = await get(`${BASE}?page=2&pageSize=10`, ownerHeaders);

            expect(res.status).toBe(200);
            const options = listCaptures[0]?.options as Record<string, unknown>;
            expect(options.page).toBe(2);
            expect(options.pageSize).toBe(10);
        });

        it('should reject unknown query params', async () => {
            const res = await get(`${BASE}?unknownParam=abc`, ownerHeaders);

            expect(res.status).toBe(400);
            expect(listCaptures).toHaveLength(0);
        });
    });

    describe('Response shape', () => {
        it('should include success field in JSON response', async () => {
            const res = await get(BASE, ownerHeaders);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
        });

        it('should include data.items and data.pagination in 200 response', async () => {
            const res = await get(BASE, ownerHeaders);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.items).toEqual([]);
            expect(body.data.pagination).toMatchObject({ page: 1, pageSize: 20, total: 0 });
        });
    });
});
