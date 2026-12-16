/**
 * Integration tests for POST /api/v1/admin/{venues,experiences}/:id/verify (HOS-3048).
 *
 * Mirrors `accommodation-verify.test.ts`. Coverage per vertical: guest 401, missing
 * VERIFY permission 403 (and the OTHER vertical's permission is not enough), verify
 * and unverify happy paths with the service called as `(actor, id, isVerified)`,
 * service NOT_FOUND 404, and a body without `isVerified` 400.
 *
 * Minimal Hono app (bypasses global middleware), mocked services and actor context,
 * and a mocked `createResponse` so the admin response schema does not validate the
 * lean fixtures.
 *
 * @module test/routes/listing-verify
 */

import { type Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../src/types.js';

const { mockVerifyListing } = vi.hoisted(() => ({ mockVerifyListing: vi.fn() }));

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        VenueService: vi.fn().mockImplementation(function () {
            return { verifyListing: mockVerifyListing };
        }),
        ExperienceService: vi.fn().mockImplementation(function () {
            return { verifyListing: mockVerifyListing };
        })
    };
});

const { mockActorRef } = vi.hoisted(() => ({
    mockActorRef: {
        value: {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            roles: ['ADMIN'],
            permissions: [] as string[]
        }
    }
}));

vi.mock('../../src/utils/actor.js', () => ({
    getActorFromContext: () => mockActorRef.value,
    isGuestActor: (actor: { roles: readonly string[] }) => actor.roles.includes('GUEST'),
    createGuestActor: () => ({ id: 'guest', roles: ['GUEST'], permissions: [] })
}));

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

vi.mock('../../src/utils/response-helpers.js', async () => {
    const actual = await vi.importActual<typeof import('../../src/utils/response-helpers.js')>(
        '../../src/utils/response-helpers.js'
    );
    return {
        ...actual,
        createResponse: (data: unknown, c: Context, statusCode = 200) =>
            c.json({ success: true, data }, statusCode as ContentfulStatusCode)
    };
});

import { adminVerifyExperienceRoute } from '../../src/routes/experience/admin/verify.js';
import { adminVerifyVenueRoute } from '../../src/routes/venue/admin/verify.js';

const LISTING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACTOR_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BASE_URL = `/${LISTING_ID}/verify`;

const CASES = [
    {
        name: 'venue',
        route: adminVerifyVenueRoute,
        permission: 'venue.verify',
        other: 'experience.verify'
    },
    {
        name: 'experience',
        route: adminVerifyExperienceRoute,
        permission: 'experience.verify',
        other: 'venue.verify'
    }
] as const;

function post(app: Hono<AppBindings>, body: unknown) {
    return app.request(BASE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
}

describe.each(CASES)('POST /:id/verify for $name (HOS-3048)', ({ route, permission, other }) => {
    let app: Hono<AppBindings>;

    beforeEach(() => {
        vi.clearAllMocks();
        mockActorRef.value = {
            id: ACTOR_ID,
            roles: ['ADMIN'],
            permissions: ['access.panelAdmin', permission]
        };
        mockVerifyListing.mockResolvedValue({
            data: { id: LISTING_ID, isVerified: true },
            error: undefined
        });
        app = new Hono<AppBindings>({ strict: false });
        app.route('/', route);
    });

    it('returns 401 for a guest actor', async () => {
        // Arrange
        mockActorRef.value = { id: 'guest', roles: ['GUEST'], permissions: [] };

        // Act
        const res = await post(app, { isVerified: true });

        // Assert
        expect(res.status).toBe(401);
    });

    it('returns 403 without the vertical verify permission, even holding the other vertical one', async () => {
        // Arrange
        mockActorRef.value = {
            id: ACTOR_ID,
            roles: ['ADMIN'],
            permissions: ['access.panelAdmin', other]
        };

        // Act
        const res = await post(app, { isVerified: true });

        // Assert
        expect(res.status).toBe(403);
        expect(mockVerifyListing).not.toHaveBeenCalled();
    });

    it('verifies: 201 and the service receives (actor, id, true)', async () => {
        // Act
        const res = await post(app, { isVerified: true });

        // Assert
        expect(res.status).toBe(201);
        const body = await res.json();
        expect(body.data.isVerified).toBe(true);
        expect(mockVerifyListing).toHaveBeenCalledTimes(1);
        const [calledActor, calledId, calledFlag] = mockVerifyListing.mock.calls[0] as [
            unknown,
            string,
            boolean
        ];
        expect(calledActor).toMatchObject({ id: ACTOR_ID });
        expect(calledId).toBe(LISTING_ID);
        expect(calledFlag).toBe(true);
    });

    it('unverifies: the service receives isVerified=false', async () => {
        // Arrange
        mockVerifyListing.mockResolvedValue({
            data: { id: LISTING_ID, isVerified: false },
            error: undefined
        });

        // Act
        const res = await post(app, { isVerified: false });

        // Assert
        expect(res.status).toBe(201);
        expect(mockVerifyListing.mock.calls[0]?.[2]).toBe(false);
    });

    it('returns 404 when the service answers NOT_FOUND', async () => {
        // Arrange
        mockVerifyListing.mockResolvedValue({
            data: undefined,
            error: { code: 'NOT_FOUND', message: 'not found' }
        });

        // Act
        const res = await post(app, { isVerified: true });

        // Assert
        expect(res.status).toBe(404);
    });

    it('returns 400 when isVerified is missing', async () => {
        // Act
        const res = await post(app, {});

        // Assert
        expect(res.status).toBe(400);
    });
});
