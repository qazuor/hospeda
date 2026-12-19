/**
 * T-303: Unit/integration tests for
 * POST /api/v1/protected/owner-promotions (create owner-promotion)
 *
 * Covers:
 *   - Route registration (not 404)
 *   - Authentication (401 for guests)
 *   - 400 when request body is invalid
 *   - 400 when required fields are missing
 *   - 201 on successful creation
 *   - ownerId is injected from the actor, not from the client body
 *   - A client-supplied ownerId in the body does not override the actor's id
 */

import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/protected/owner-promotions';
const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FORGED_OWNER_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

// ---------------------------------------------------------------------------
// Spy on OwnerPromotionService.prototype.create to control returned data
// without hitting the DB and to capture what the handler passes to the service.
// ---------------------------------------------------------------------------

const createCaptures: Array<{ actor: unknown; data: unknown }> = [];
let mockCreateImpl: (
    actor: unknown,
    data: unknown
) => Promise<{ data: unknown; error: unknown }> | { data: unknown; error: unknown } = async (
    _actor,
    data
) => ({
    data: {
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        slug: 'test-promo',
        ownerId: ACTOR_ID,
        title: 'Test Promotion',
        description: null,
        discountType: 'percentage',
        discountValue: 10,
        minNights: null,
        validFrom: new Date('2025-01-01').toISOString(),
        validUntil: null,
        maxRedemptions: null,
        currentRedemptions: 0,
        lifecycleState: 'DRAFT',
        createdAt: new Date('2025-01-01').toISOString(),
        updatedAt: new Date('2025-01-01').toISOString(),
        ...(data as object)
    },
    error: undefined
});

vi.mock('@repo/service-core', async (importOriginal) => {
    const orig = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...orig,
        OwnerPromotionService: class MockOwnerPromotionService extends orig.OwnerPromotionService {
            // biome-ignore lint/complexity/noUselessConstructor: need to call super
            constructor(...args: ConstructorParameters<typeof orig.OwnerPromotionService>) {
                super(...args);
            }

            override async create(
                actor: Parameters<typeof orig.OwnerPromotionService.prototype.create>[0],
                data: Parameters<typeof orig.OwnerPromotionService.prototype.create>[1]
            ): ReturnType<typeof orig.OwnerPromotionService.prototype.create> {
                createCaptures.push({ actor, data });
                return mockCreateImpl(actor, data) as ReturnType<
                    typeof orig.OwnerPromotionService.prototype.create
                >;
            }
        }
    };
});

// The entitlement/limit gate reads the effective set from the DB; it is replaced by a spy so
// each test decides whether the owner passes it (the gate itself is covered elsewhere).
const gateMock = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/utils/listing-access/user-gate', async (importOriginal) => {
    const orig =
        await importOriginal<typeof import('../../../../src/utils/listing-access/user-gate')>();
    return { ...orig, enforceUserGate: gateMock };
});

/** Minimal valid body — no ownerId (client must NOT supply it). */
const validBody = {
    title: 'Test Promotion',
    discountType: 'percentage',
    discountValue: 10,
    validFrom: '2025-01-01T00:00:00.000Z'
};

/** Headers every request needs to get past `validationMiddleware`. */
const BASE_HEADERS = {
    'content-type': 'application/json',
    'user-agent': 'vitest',
    accept: 'application/json'
} as const;

/** Mock-actor headers of an owner that holds `OWNER_PROMOTION_CREATE`. */
const ownerHeaders = {
    ...BASE_HEADERS,
    'x-mock-actor-role': RoleEnum.HOST,
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-permissions': JSON.stringify([
        PermissionEnum.ACCESS_API_PUBLIC,
        PermissionEnum.ACCESS_API_PRIVATE,
        PermissionEnum.OWNER_PROMOTION_CREATE
    ])
};

describe('POST /api/v1/protected/owner-promotions — create owner-promotion (T-303)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        createCaptures.length = 0;
        gateMock.mockReset();
        gateMock.mockResolvedValue(undefined);
        mockCreateImpl = async (_actor, data) => ({
            data: {
                id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                slug: 'test-promo',
                ownerId: ACTOR_ID,
                title: 'Test Promotion',
                description: null,
                discountType: 'percentage',
                discountValue: 10,
                minNights: null,
                validFrom: new Date('2025-01-01').toISOString(),
                validUntil: null,
                maxRedemptions: null,
                currentRedemptions: 0,
                lifecycleState: 'DRAFT',
                createdAt: new Date('2025-01-01').toISOString(),
                updatedAt: new Date('2025-01-01').toISOString(),
                ...(data as object)
            },
            error: undefined
        });
    });

    const post = (headers: Record<string, string>, payload: unknown = validBody) =>
        app.request(BASE, { method: 'POST', headers, body: JSON.stringify(payload) });

    // -----------------------------------------------------------------------
    // Route registration + authentication
    // -----------------------------------------------------------------------

    describe('Route Registration', () => {
        it('should return JSON content-type', async () => {
            const res = await post(BASE_HEADERS);
            expect(res.headers.get('content-type') ?? '').toContain('application/json');
        });
    });

    describe('Authentication', () => {
        it('should return 401 for unauthenticated request (no headers)', async () => {
            const res = await post(BASE_HEADERS);
            expect(res.status).toBe(401);
            expect(createCaptures).toHaveLength(0);
        });

        it('should return 401 for guest actor', async () => {
            const res = await post({ ...BASE_HEADERS, 'x-mock-actor-role': 'GUEST' });
            expect(res.status).toBe(401);
            expect(createCaptures).toHaveLength(0);
        });

        it('should return 403 for an actor without OWNER_PROMOTION_CREATE', async () => {
            const res = await post({
                ...ownerHeaders,
                'x-mock-actor-permissions': JSON.stringify([PermissionEnum.ACCESS_API_PRIVATE])
            });
            expect(res.status).toBe(403);
            expect(createCaptures).toHaveLength(0);
        });
    });

    // -----------------------------------------------------------------------
    // Validation (400)
    // -----------------------------------------------------------------------

    describe('400 — validation errors', () => {
        it('should return 400 when title is missing', async () => {
            const { title: _omit, ...bodyWithoutTitle } = validBody;
            const res = await post(ownerHeaders, bodyWithoutTitle);
            expect(res.status).toBe(400);
            expect(createCaptures).toHaveLength(0);
        });

        it('should return 400 when discountValue is negative', async () => {
            const res = await post(ownerHeaders, { ...validBody, discountValue: -5 });
            expect(res.status).toBe(400);
            expect(createCaptures).toHaveLength(0);
        });
    });

    // -----------------------------------------------------------------------
    // 201 — successful creation + server-side ownerId injection
    // -----------------------------------------------------------------------

    describe('201 — success', () => {
        it('should return 201 with valid body and authenticated actor', async () => {
            const res = await post(ownerHeaders);

            expect(res.status).toBe(201);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data).toHaveProperty('id');
            expect(body.data).toHaveProperty('ownerId', ACTOR_ID);
            expect(body.data).toHaveProperty('title', 'Test Promotion');
            expect(gateMock).toHaveBeenCalledOnce();
        });

        it('should inject ownerId from actor, not from request body', async () => {
            const res = await post(ownerHeaders);

            expect(res.status).toBe(201);
            expect(createCaptures).toHaveLength(1);
            expect((createCaptures[0]?.data as Record<string, unknown>)?.ownerId).toBe(ACTOR_ID);
        });

        it('should reject a client-supplied ownerId (strict schema) without reaching the service', async () => {
            const res = await post(ownerHeaders, { ...validBody, ownerId: FORGED_OWNER_ID });

            // OwnerPromotionCreateRequestSchema omits ownerId and is `.strict()`, so a forged
            // key is rejected before the service is reached.
            expect(res.status).toBe(400);
            expect(createCaptures).toHaveLength(0);
        });
    });

    // -----------------------------------------------------------------------
    // HOS-2361: the target travels as entityType + entityId only
    // -----------------------------------------------------------------------

    describe('target contract (HOS-2361)', () => {
        const LISTING_ID = '44444444-4444-4444-8444-444444444444';

        it('rejects the retired accommodationId alias with a 400 and never reaches the service', async () => {
            const res = await post(ownerHeaders, { ...validBody, accommodationId: LISTING_ID });

            expect(res.status).toBe(400);
            expect(createCaptures).toHaveLength(0);
        });

        it('accepts entityType + entityId and hands them to the service', async () => {
            const res = await post(ownerHeaders, {
                ...validBody,
                entityType: 'accommodation',
                entityId: LISTING_ID
            });

            expect(res.status).toBe(201);
            expect(createCaptures).toHaveLength(1);
            expect(createCaptures[0]?.data).toMatchObject({
                entityType: 'accommodation',
                entityId: LISTING_ID
            });
        });

        it('rejects a venue entityType on the accommodation door', async () => {
            const res = await post(ownerHeaders, {
                ...validBody,
                entityType: 'venue',
                entityId: LISTING_ID
            });

            expect(res.status).toBe(400);
            expect(createCaptures).toHaveLength(0);
        });
    });

    // -----------------------------------------------------------------------
    // Entitlement gate + service error propagation
    // -----------------------------------------------------------------------

    describe('Entitlement gate', () => {
        it('answers 403 ENTITLEMENT_REQUIRED and never creates when the gate refuses', async () => {
            gateMock.mockRejectedValueOnce(
                new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Entitlement required')
            );

            const res = await post(ownerHeaders);

            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.error.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
            expect(createCaptures).toHaveLength(0);
        });
    });

    describe('Service error propagation', () => {
        it('should propagate a returned service error as 400 VALIDATION_ERROR', async () => {
            mockCreateImpl = async (_actor, _data) => ({
                data: null,
                error: { code: ServiceErrorCode.VALIDATION_ERROR, message: 'slug already exists' }
            });

            const res = await post(ownerHeaders);

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        });

        it('should handle ServiceError thrown from service', async () => {
            mockCreateImpl = async (_actor, _data) => {
                throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'slug conflict (thrown)');
            };

            const res = await post(ownerHeaders);

            expect(res.status).toBe(400);
            const body = await res.json();
            expect(body.error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        });
    });
});
