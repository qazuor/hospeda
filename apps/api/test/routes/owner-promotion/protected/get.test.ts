/**
 * T-302: Unit/integration tests for
 * GET /api/v1/protected/owner-promotions/:id (get own owner-promotion by ID)
 *
 * Covers:
 *   - Route registration (not 404)
 *   - Authentication (401 for guests)
 *   - 404 when promotion does not exist
 *   - the service's FORBIDDEN answer maps to 403 (the service decides ownership)
 *   - 200 with correct shape when the owner retrieves their own promotion
 *   - Response shape (OwnerPromotionProtectedSchema fields present)
 */

import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/protected/owner-promotions';
const VALID_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// ---------------------------------------------------------------------------
// Spy on OwnerPromotionService.prototype.getById to control returned data
// without hitting the DB.
// ---------------------------------------------------------------------------

const getByIdCaptures: Array<{ actor: unknown; id: string }> = [];
let mockGetByIdImpl: (
    actor: unknown,
    id: string
) => Promise<{ data: unknown; error: unknown }> | { data: unknown; error: unknown } = async (
    _actor,
    _id
) => ({ data: null, error: { code: ServiceErrorCode.NOT_FOUND, message: 'not found' } });

vi.mock('@repo/service-core', async (importOriginal) => {
    const orig = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...orig,
        OwnerPromotionService: class MockOwnerPromotionService extends orig.OwnerPromotionService {
            // biome-ignore lint/complexity/noUselessConstructor: need to call super
            constructor(...args: ConstructorParameters<typeof orig.OwnerPromotionService>) {
                super(...args);
            }

            override async getById(
                actor: Parameters<typeof orig.OwnerPromotionService.prototype.getById>[0],
                id: string
            ): ReturnType<typeof orig.OwnerPromotionService.prototype.getById> {
                getByIdCaptures.push({ actor, id });
                return mockGetByIdImpl(actor, id) as ReturnType<
                    typeof orig.OwnerPromotionService.prototype.getById
                >;
            }
        }
    };
});

const OWNER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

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

/** A promotion row that satisfies `OwnerPromotionProtectedSchema`. */
const makePromotion = (overrides: Readonly<Record<string, unknown>> = {}) => ({
    id: VALID_UUID,
    slug: 'test-promo-slug',
    ownerId: OWNER_ID,
    accommodationId: null,
    entityType: 'accommodation',
    entityId: null,
    title: 'Test Promotion',
    description: null,
    discountType: 'percentage',
    discountValue: 10,
    minNights: null,
    validFrom: new Date('2025-01-01').toISOString(),
    validUntil: null,
    maxRedemptions: null,
    currentRedemptions: 0,
    lifecycleState: 'ACTIVE',
    createdAt: new Date('2025-01-01').toISOString(),
    updatedAt: new Date('2025-01-01').toISOString(),
    ...overrides
});

describe('GET /api/v1/protected/owner-promotions/:id — get own promotion by ID (T-302)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        getByIdCaptures.length = 0;
        mockGetByIdImpl = async () => ({
            data: null,
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'not found' }
        });
    });

    const get = (id: string, headers: Record<string, string>) =>
        app.request(`${BASE}/${id}`, { method: 'GET', headers });

    describe('Route Registration', () => {
        it('is registered: a guest reaches the auth gate (401), not the router (404)', async () => {
            const res = await get(VALID_UUID, BASE_HEADERS);
            expect(res.status).toBe(401);
        });

        it('should return JSON content-type', async () => {
            const res = await get(VALID_UUID, BASE_HEADERS);
            expect(res.headers.get('content-type') ?? '').toContain('application/json');
        });
    });

    describe('Authentication', () => {
        it('should return 401 for unauthenticated request (no headers)', async () => {
            const res = await get(VALID_UUID, BASE_HEADERS);
            expect(res.status).toBe(401);
            expect(getByIdCaptures).toHaveLength(0);
        });

        it('should return 401 for guest actor', async () => {
            const res = await get(VALID_UUID, { ...BASE_HEADERS, 'x-mock-actor-role': 'GUEST' });
            expect(res.status).toBe(401);
            expect(getByIdCaptures).toHaveLength(0);
        });

        it('should return 403 for an actor without OWNER_PROMOTION_VIEW_OWN', async () => {
            const res = await get(VALID_UUID, {
                ...ownerHeaders,
                'x-mock-actor-permissions': JSON.stringify([PermissionEnum.ACCESS_API_PRIVATE])
            });
            expect(res.status).toBe(403);
            expect(getByIdCaptures).toHaveLength(0);
        });

        it('should return 400 for a malformed id before reaching the service', async () => {
            const res = await get('not-a-uuid', ownerHeaders);
            expect(res.status).toBe(400);
            expect(getByIdCaptures).toHaveLength(0);
        });
    });

    describe('404 — not found', () => {
        it('should return 404 when service returns NOT_FOUND error', async () => {
            mockGetByIdImpl = async () => ({
                data: null,
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'ownerPromotion not found' }
            });

            const res = await get(VALID_UUID, ownerHeaders);

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(getByIdCaptures).toHaveLength(1);
        });

        it('should use the NOT_FOUND path when service throws ServiceError with NOT_FOUND code', async () => {
            mockGetByIdImpl = async () => {
                throw new ServiceError(
                    ServiceErrorCode.NOT_FOUND,
                    'ownerPromotion not found (thrown)'
                );
            };

            const res = await get(VALID_UUID, ownerHeaders);

            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe(ServiceErrorCode.NOT_FOUND);
        });

        it('should return 404 for a venue promotion (not reachable through this door)', async () => {
            mockGetByIdImpl = async () => ({
                data: makePromotion({ entityType: 'venue', entityId: OTHER_UUID }),
                error: undefined
            });

            const res = await get(VALID_UUID, ownerHeaders);

            expect(res.status).toBe(404);
        });
    });

    describe('FORBIDDEN from the service', () => {
        it('should return 403 when service returns FORBIDDEN error', async () => {
            mockGetByIdImpl = async () => ({
                data: null,
                error: {
                    code: ServiceErrorCode.FORBIDDEN,
                    message: 'Permission denied: Insufficient permissions to view owner promotion'
                }
            });

            const res = await get(OTHER_UUID, ownerHeaders);

            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe(ServiceErrorCode.FORBIDDEN);
        });

        it('should return 403 when service throws FORBIDDEN ServiceError', async () => {
            mockGetByIdImpl = async () => {
                throw new ServiceError(
                    ServiceErrorCode.FORBIDDEN,
                    'Permission denied: Insufficient permissions to view owner promotion'
                );
            };

            const res = await get(OTHER_UUID, ownerHeaders);

            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.error.code).toBe(ServiceErrorCode.FORBIDDEN);
        });
    });

    describe('200 — success', () => {
        it('should return 200 with promotion data when service returns a promotion', async () => {
            mockGetByIdImpl = async () => ({ data: makePromotion(), error: undefined });

            const res = await get(VALID_UUID, ownerHeaders);

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data).toMatchObject({
                id: VALID_UUID,
                ownerId: OWNER_ID,
                title: 'Test Promotion',
                discountType: 'percentage',
                discountValue: 10,
                currentRedemptions: 0
            });
            expect(body.data).toHaveProperty('validFrom');
            expect(body.data).toHaveProperty('createdAt');
            expect(body.data).toHaveProperty('updatedAt');
            expect(getByIdCaptures[0]?.id).toBe(VALID_UUID);
        });

        it('should return draft promotion (no lifecycleState gate on protected route)', async () => {
            mockGetByIdImpl = async () => ({
                data: makePromotion({
                    slug: 'draft-promo',
                    title: 'Draft Promotion',
                    discountType: 'fixed',
                    discountValue: 500,
                    lifecycleState: 'DRAFT'
                }),
                error: undefined
            });

            const res = await get(VALID_UUID, ownerHeaders);

            // The protected route must NOT gate on lifecycleState = ACTIVE:
            // a DRAFT promotion is returned to the owner, not turned into a 404.
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data).toMatchObject({ title: 'Draft Promotion', lifecycleState: 'DRAFT' });
        });
    });

    describe('HTTP Method Restrictions', () => {
        it('should reject POST requests with 404 (no POST route on this path)', async () => {
            const res = await app.request(`${BASE}/${VALID_UUID}`, {
                method: 'POST',
                headers: { ...BASE_HEADERS, 'content-type': 'application/json' },
                body: JSON.stringify({})
            });
            expect(res.status).toBe(404);
        });
    });
});
