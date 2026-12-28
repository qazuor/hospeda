/** TEST:V5:3 real-router coverage for the closed step-2 list. */
import { PermissionEnum, RoleEnum, ServiceErrorCode, UserSchema } from '@repo/schemas';
import {
    AccommodationService,
    ExperienceService,
    UserService,
    VenueService
} from '@repo/service-core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { protectedAccommodationRoutes } from '../../src/routes/accommodation/protected/index';
import {
    protectedBillingSubscriptionReadRoutes,
    protectedBillingSubscriptionRoutes
} from '../../src/routes/billing-subscription/index';
import { protectedExperienceRoutes } from '../../src/routes/experience/protected/index';
import { protectedUserRoutes } from '../../src/routes/user/protected/index';
import { protectedVenueRoutes } from '../../src/routes/venue/protected/index';
import type { AppBindings } from '../../src/types';
import { injectClock } from '../../src/utils/clock';

const cancellationRouteMocks = vi.hoisted(() => ({
    readOwnPlanState: vi.fn(async () => ({ subscriptions: [], deferredCourtesies: [] })),
    readLiveGrantAnchors: vi.fn(async () => []),
    readOwnEndedSubscriptions: vi.fn(async () => []),
    readSubscription: vi.fn(async () => null)
}));
// HOS-2328: the own-subscriptions read moved to the service-core plan-state reader.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    readOwnPlanState: cancellationRouteMocks.readOwnPlanState,
    // The own-subscriptions read also lists live permanent grants (HOS-2758): a DB read.
    readLiveGrantAnchors: cancellationRouteMocks.readLiveGrantAnchors,
    readOwnEndedSubscriptions: cancellationRouteMocks.readOwnEndedSubscriptions
}));
vi.mock('../../src/routes/billing-subscription/read-own-declined-signups', () => ({
    readOwnDeclinedSignups: vi.fn(async () => ({ retry: [], expired: [] }))
}));
vi.mock('../../src/routes/billing-subscription/read-subscription', () => ({
    readSubscription: cancellationRouteMocks.readSubscription
}));

// The Mi suscripción route reads the injected clock before calling the reader (HOS-2328).
injectClock({ clock: { now: () => new Date('2026-11-19T12:00:00.000Z') } });

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const LISTING_ID = '22222222-2222-4222-8222-222222222222';
const app = (options: {
    readonly emailVerified: boolean;
    readonly permissions?: PermissionEnum[];
}) => {
    const { emailVerified, permissions = [] } = options;
    const result = new Hono<AppBindings>();
    result.onError((error, c) => {
        if (error instanceof HTTPException)
            return c.json(
                {
                    error: {
                        code: error.status === 403 ? ServiceErrorCode.FORBIDDEN : 'HTTP_ERROR'
                    }
                },
                error.status
            );
        return c.json({ error: { code: 'INTERNAL_ERROR' } }, 500);
    });
    result.use('*', (c, next) => {
        c.set('actor', { id: OWNER_ID, roles: [RoleEnum.USER], permissions, emailVerified });
        return next();
    });
    result.route('/api/v1/protected/accommodations', protectedAccommodationRoutes);
    result.route('/api/v1/protected/venues', protectedVenueRoutes);
    result.route('/api/v1/protected/experiences', protectedExperienceRoutes);
    result.route('/api/v1/protected/users', protectedUserRoutes);
    result.route('/api/v1/protected/billing/subscriptions', protectedBillingSubscriptionRoutes);
    result.route('/api/v1/protected/billing-subscription', protectedBillingSubscriptionReadRoutes);
    return result;
};
async function probe(options: {
    readonly target: Hono<AppBindings>;
    readonly path: string;
    readonly method?: 'GET' | 'POST';
}) {
    const { target, path } = options;
    const response = await target.request(path, {
        method:
            options.method ??
            (path.includes('/reactivate') ||
            path.includes('/purge') ||
            path.endsWith('/publish') ||
            path.includes('/subscriptions')
                ? 'POST'
                : 'GET'),
        headers: { 'Content-Type': 'application/json' },
        body: options.method === 'POST' ? '{}' : undefined
    });
    const body = (await response.json().catch(() => ({}))) as { error?: { code?: string } };
    return { status: response.status, error: { code: body.error?.code } };
}

describe('TEST:V5:3 TEST:1692:1 the closed list passes step 2 on the real routers', () => {
    afterEach(() => vi.restoreAllMocks());
    it('allows Mi Cuenta and the three own-list routes', async () => {
        const profile = UserSchema.parse({
            id: OWNER_ID,
            slug: 'owner',
            firstName: 'Owner',
            email: 'owner@example.test',
            createdAt: new Date(),
            updatedAt: new Date(),
            createdById: null,
            updatedById: null
        });
        const userSpy = vi
            .spyOn(UserService.prototype, 'getById')
            .mockResolvedValue({ data: profile });
        const venueSpy = vi
            .spyOn(VenueService.prototype, 'listOwn')
            .mockResolvedValue({ data: { listings: [] } } as never);
        const experienceSpy = vi
            .spyOn(ExperienceService.prototype, 'listOwn')
            .mockResolvedValue({ data: { listings: [] } } as never);
        const accommodationSpy = vi
            .spyOn(AccommodationService.prototype, 'list')
            .mockResolvedValue({ data: { items: [], total: 0 } } as never);
        for (const [path, spy] of [
            [`/api/v1/protected/users/${OWNER_ID}`, userSpy],
            ['/api/v1/protected/venues/mine', venueSpy],
            ['/api/v1/protected/experiences/mine', experienceSpy],
            ['/api/v1/protected/accommodations', accommodationSpy]
        ] as const) {
            expect((await probe({ target: app({ emailVerified: false }), path })).status).toBe(200);
            expect(spy).toHaveBeenCalled();
        }
    });
    const covered: Array<{
        readonly op: string;
        readonly path: string;
        readonly method?: 'POST';
        readonly permissions?: PermissionEnum[];
    }> = [
        {
            op: 'READ_OWN',
            path: '/api/v1/protected/billing-subscription',
            permissions: [PermissionEnum.BILLING_VIEW_OWN]
        },
        {
            op: 'READ_OWN',
            path: `/api/v1/protected/billing-subscription/${OWNER_ID}/cancellation-preview`,
            permissions: [PermissionEnum.BILLING_VIEW_OWN]
        },
        {
            op: 'CLOSE_ACCOUNT',
            path: `/api/v1/protected/billing-subscription/${OWNER_ID}/cancellation`,
            method: 'POST' as const
        },
        ...(['accommodations', 'venues', 'experiences'] as const).map((v) => ({
            op: 'REACTIVATE_LISTING',
            path: `/api/v1/protected/${v}/${LISTING_ID}/reactivate`
        })),
        ...(['accommodations', 'venues', 'experiences'] as const).map((v) => ({
            op: 'DELETE_LISTING',
            path: `/api/v1/protected/${v}/${LISTING_ID}/purge`
        })),
        ...(['accommodations', 'venues', 'experiences'] as const).flatMap((v) => [
            { op: 'READ_OWN', path: `/api/v1/protected/${v}/${LISTING_ID}/purge-preview` },
            { op: 'READ_OWN', path: `/api/v1/protected/${v}/${LISTING_ID}/support-edits` }
        ])
    ];
    it('keeps venue routes in the closed route set', () => {
        expect(covered.filter(({ path }) => path.includes('/venues/'))).toHaveLength(4);
    });
    it.each(covered)('$op passes step 2 on $path', async ({ path, method, permissions = [] }) => {
        cancellationRouteMocks.readOwnPlanState.mockClear();
        cancellationRouteMocks.readSubscription.mockClear();
        const unverified = await probe({
            target: app({ emailVerified: false, permissions }),
            path,
            method
        });
        const verified = await probe({
            target: app({ emailVerified: true, permissions }),
            path,
            method
        });
        expect(unverified).toEqual(verified);
        expect(unverified.error.code).not.toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
        if (path.endsWith('/billing-subscription')) {
            expect(unverified.status).toBe(200);
            expect(cancellationRouteMocks.readOwnPlanState).toHaveBeenCalled();
        } else if (path.endsWith('/cancellation') && method === 'POST') {
            expect(cancellationRouteMocks.readSubscription).toHaveBeenCalled();
            expect(unverified.status).toBe(404);
        } else if (path.endsWith('/cancellation-preview')) {
            expect(cancellationRouteMocks.readSubscription).toHaveBeenCalled();
            expect(unverified.status).toBe(404);
        }
    });
});

describe('TEST:V5:3 TEST:1692:2 outside the closed list step 2 answers the same with and without permission', () => {
    it('HOS-1579 plan change rejects an unverified email before ownership', async () => {
        cancellationRouteMocks.readSubscription.mockClear();
        const path = `/api/v1/protected/billing-subscription/${OWNER_ID}/plan-change`;
        const unverified = await probe({
            target: app({ emailVerified: false }),
            path,
            method: 'POST'
        });
        expect(unverified.status).toBe(403);
        expect(unverified.error.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
        expect(cancellationRouteMocks.readSubscription).not.toHaveBeenCalled();
    });
    it.each([
        'pause',
        'resume'
    ])('HOS-1580 %s rejects an unverified email before ownership', async (act) => {
        cancellationRouteMocks.readSubscription.mockClear();
        const path = `/api/v1/protected/billing-subscription/${OWNER_ID}/${act}`;
        const unverified = await probe({
            target: app({ emailVerified: false }),
            path,
            method: 'POST'
        });
        expect(unverified.status).toBe(403);
        expect(unverified.error.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
        expect(cancellationRouteMocks.readSubscription).not.toHaveBeenCalled();
    });
    it.each([
        '/api/v1/protected/accommodations/22222222-2222-4222-8222-222222222222/publish',
        '/api/v1/protected/billing/subscriptions'
    ])('%s refuses before permissions', async (path) => {
        const without = await probe({ target: app({ emailVerified: false }), path });
        const withAll = await probe({
            target: app({ emailVerified: false, permissions: Object.values(PermissionEnum) }),
            path
        });
        expect(without).toEqual(withAll);
        expect(without.status).toBe(403);
        expect(without.error.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
    });
    it('keeps the verified publish request beyond step 2', async () => {
        expect(
            (
                await probe({
                    target: app({ emailVerified: true }),
                    path: '/api/v1/protected/accommodations/22222222-2222-4222-8222-222222222222/publish'
                })
            ).error.code
        ).not.toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
    });
});
