/**
 * HOS-3116 parity: venue and experience review creation requires the tourist
 * `write_reviews` entitlement, exactly like the accommodation and destination routes.
 */
import { PermissionEnum, RoleEnum, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../src/middlewares/response';
import { protectedCreateExperienceReviewRoute } from '../../src/routes/experience/protected/createReview';
import { protectedCreateVenueReviewRoute } from '../../src/routes/venue/protected/createReview';
import type { AppBindings } from '../../src/types';

const IDS = {
    allowed: '11111111-1111-4111-8111-111111111111',
    denied: '22222222-2222-4222-8222-222222222222',
    listing: '44444444-4444-4444-8444-444444444444'
} as const;

const mocks = vi.hoisted(() => ({
    effectiveSet: vi.fn(),
    venueReview: vi.fn(),
    experienceReview: vi.fn(),
    assertWritable: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenueReviewService: class {
            create = mocks.venueReview;
        },
        ExperienceReviewService: class {
            create = mocks.experienceReview;
        },
        assertListingWritable: mocks.assertWritable
    };
});
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mocks.effectiveSet })
}));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));

const headers = {
    'content-type': 'application/json',
    'user-agent': 'vitest',
    accept: 'application/json'
};

function buildApp({
    route,
    userId,
    permissions
}: {
    route: Hono<AppBindings>;
    userId: string;
    permissions: PermissionEnum[];
}) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set('actor', {
            id: userId,
            roles: [RoleEnum.USER],
            permissions,
            emailVerified: true
        });
        return next();
    });
    app.route('/case', route);
    return app;
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.effectiveSet.mockImplementation(
        async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries:
                    userId === IDS.allowed && vertical === VerticalEnum.TOURIST
                        ? [{ key: 'write_reviews', value: 1, strategy: 'MAX' as const }]
                        : []
            })
    );
    mocks.assertWritable.mockResolvedValue(undefined);
    mocks.venueReview.mockResolvedValue({
        error: { code: ServiceErrorCode.ALREADY_EXISTS, message: 'Review already exists' }
    });
    mocks.experienceReview.mockResolvedValue({
        error: { code: ServiceErrorCode.ALREADY_EXISTS, message: 'Review already exists' }
    });
});

describe('HOS-3116 write_reviews gate on venue and experience review creation', () => {
    const cases = [
        {
            name: 'venue',
            route: protectedCreateVenueReviewRoute,
            permission: PermissionEnum.VENUE_REVIEW_CREATE,
            otherPermission: PermissionEnum.EXPERIENCE_REVIEW_CREATE,
            service: mocks.venueReview,
            rating: { food: 4, service: 4, ambiance: 4, value: 4 }
        },
        {
            name: 'experience',
            route: protectedCreateExperienceReviewRoute,
            permission: PermissionEnum.EXPERIENCE_REVIEW_CREATE,
            otherPermission: PermissionEnum.VENUE_REVIEW_CREATE,
            service: mocks.experienceReview,
            rating: { guide: 4, organization: 4, safety: 4, value: 4 }
        }
    ] as const;

    for (const { name, route, service, permission, otherPermission, rating } of cases) {
        it(`${name}: checks permission before input and listing lookup`, async () => {
            mocks.assertWritable.mockRejectedValue(
                new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found')
            );
            const app = buildApp({ route, userId: IDS.allowed, permissions: [otherPermission] });

            for (const listingId of [IDS.listing, 'not-a-uuid']) {
                const res = await app.request(`/case/${listingId}/reviews`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ rating })
                });

                expect(res.status).toBe(403);
                expect(await res.json()).toMatchObject({
                    error: { code: ServiceErrorCode.FORBIDDEN }
                });
            }
            expect(mocks.assertWritable).not.toHaveBeenCalled();
            expect(mocks.effectiveSet).not.toHaveBeenCalled();
            expect(service).not.toHaveBeenCalled();
        });

        it(`${name}: refuses 403 ENTITLEMENT_REQUIRED without write_reviews, before the service`, async () => {
            const app = buildApp({ route, userId: IDS.denied, permissions: [permission] });

            const res = await app.request(`/case/${IDS.listing}/reviews`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ rating })
            });

            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({
                error: {
                    code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
                    details: { entitlementKey: 'write_reviews' }
                }
            });
            expect(service).not.toHaveBeenCalled();
            expect(mocks.effectiveSet).toHaveBeenCalledWith({
                userId: IDS.denied,
                vertical: VerticalEnum.TOURIST
            });
        });

        it(`${name}: answers 404 (not 403) for a missing or hidden listing even without write_reviews`, async () => {
            mocks.assertWritable.mockRejectedValue(
                new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found')
            );
            const app = buildApp({ route, userId: IDS.denied, permissions: [permission] });

            const res = await app.request(`/case/${IDS.listing}/reviews`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ rating })
            });

            expect(res.status).toBe(404);
            expect(await res.json()).toMatchObject({
                error: { code: ServiceErrorCode.NOT_FOUND }
            });
            expect(mocks.effectiveSet).not.toHaveBeenCalled();
            expect(service).not.toHaveBeenCalled();
        });

        it(`${name}: reaches the service when the actor holds write_reviews`, async () => {
            const app = buildApp({ route, userId: IDS.allowed, permissions: [permission] });

            const res = await app.request(`/case/${IDS.listing}/reviews`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ rating })
            });

            expect(res.status).toBe(409);
            expect(service).toHaveBeenCalledTimes(1);
        });
    }
});
