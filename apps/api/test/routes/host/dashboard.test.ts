/** Host dashboard property counts and unread conversations after plan removal. */
import {
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    type VerticalEnum
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types';

// ---------------------------------------------------------------------------
// Mocks — the route calls real services. We mock those
// so we can assert the MAPPED dashboard shape. `@repo/service-core` keeps its
// real exports (ServiceError / RoleEnum are used by the entitlement middleware
// and the route's error path) and only overrides the two service classes.
// ---------------------------------------------------------------------------

const getByOwnerMock = vi.fn();
const getUnreadCountMock = vi.fn();
const readOwnPlanStateMock = vi.fn();
const readOwnAgreementTitlesMock = vi.fn(async () => ({ titles: [] }));

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return {
        ...actual,
        readOwnPlanState: (...args: unknown[]) => readOwnPlanStateMock(...args),
        readOwnAgreementTitles: () => readOwnAgreementTitlesMock(),
        AccommodationService: class {
            getByOwner = getByOwnerMock;
        },
        ConversationService: class {
            getUnreadCount = getUnreadCountMock;
        }
    };
});

vi.mock('../../../src/utils/clock', () => ({
    getClock: () => ({ clock: { now: () => new Date('2026-11-22T12:00:00Z') } })
}));

/** Entitlement keys the mocked effective set grants; `[]` is a host with no plan. */
const grantedKeys = vi.hoisted(() => ({ current: ['view_basic_stats'] as string[] }));
const effectiveSetMock = vi.hoisted(() => vi.fn());

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) => {
            effectiveSetMock({ userId, vertical });
            return rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: grantedKeys.current.map((key) => ({
                    key,
                    value: 1,
                    strategy: 'MAX' as const
                }))
            });
        }
    })
}));

// Import AFTER the mocks are registered so the route picks up the mocked deps.
const { hostDashboardRoute } = await import('../../../src/routes/host/protected/dashboard');

// ---------------------------------------------------------------------------
// Default mock state — overridden per-test as needed.
// ---------------------------------------------------------------------------

/** Build a successful getByOwner result wrapping the given accommodations. */
function ok(accommodations: Array<{ id: string; publicationStatus: PublicationStatusEnum }>) {
    return { data: { accommodations }, error: undefined };
}

beforeEach(() => {
    grantedKeys.current = ['view_basic_stats'];
    effectiveSetMock.mockReset();
    getByOwnerMock.mockReset();
    getUnreadCountMock.mockReset();
    readOwnPlanStateMock.mockReset();
    readOwnPlanStateMock.mockResolvedValue({ subscriptions: [], deferredCourtesies: [] });

    // Default: no accommodations and no unread conversations.
    getByOwnerMock.mockResolvedValue(ok([]));
    getUnreadCountMock.mockResolvedValue({ data: { count: 0 }, error: undefined });
});

afterEach(() => {
    vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Minimal error handler mirroring production createErrorHandler() shape.
// ---------------------------------------------------------------------------

const SERVICE_ERROR_HTTP_STATUS: Partial<Record<ServiceErrorCode, number>> = {
    [ServiceErrorCode.ENTITLEMENT_REQUIRED]: 403,
    [ServiceErrorCode.LIMIT_REACHED]: 403,
    [ServiceErrorCode.FORBIDDEN]: 403,
    [ServiceErrorCode.UNAUTHORIZED]: 401,
    [ServiceErrorCode.NOT_FOUND]: 404,
    [ServiceErrorCode.VALIDATION_ERROR]: 400
};

function attachTestErrorHandler(app: Hono<AppBindings>): void {
    app.onError((error, c) => {
        if (error instanceof ServiceError) {
            const status = SERVICE_ERROR_HTTP_STATUS[error.code] ?? 500;
            return c.json(
                {
                    success: false,
                    error: {
                        code: error.code,
                        message: error.message,
                        ...(error.details ? { details: error.details } : {})
                    }
                },
                status as 400 | 401 | 403 | 404 | 500
            );
        }
        if (error instanceof HTTPException) {
            return error.getResponse();
        }
        return c.json(
            { success: false, error: { code: 'INTERNAL_ERROR', message: String(error) } },
            500
        );
    });
}

// ---------------------------------------------------------------------------
// Helpers — build test apps with entitlements injected BEFORE the route
// ---------------------------------------------------------------------------

/** Inject a minimal host actor. */
function injectHostActor(app: Hono<AppBindings>): void {
    app.use((c, next) => {
        c.set('actor', {
            id: '00000000-0000-0000-0000-000000000010',
            roles: [RoleEnum.HOST],
            permissions: []
        });
        return next();
    });
}

/**
 * Build a test app with the given entitlement keys.
 * Middleware order: error handler → actor → entitlements → route.
 * Entitlements are set BEFORE the route is mounted so they run first.
 */
function buildApp(): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    attachTestErrorHandler(app);
    injectHostActor(app);
    app.route('/', hostDashboardRoute);
    return app;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('GET /api/v1/protected/host/dashboard (SPEC-205)', () => {
    describe('properties mapping (grouped by publicationStatus)', () => {
        it('groups counts: 2 PUBLISHED + 1 DRAFT + 1 ARCHIVED → total 4', async () => {
            // Arrange
            getByOwnerMock.mockResolvedValue(
                ok([
                    { id: 'a1', publicationStatus: PublicationStatusEnum.PUBLISHED },
                    { id: 'a2', publicationStatus: PublicationStatusEnum.PUBLISHED },
                    { id: 'd1', publicationStatus: PublicationStatusEnum.DRAFT },
                    { id: 'ar1', publicationStatus: PublicationStatusEnum.ARCHIVED }
                ])
            );
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert
            expect(res.status).toBe(200);
            expect(body.data.properties).toEqual({
                total: 4,
                published: 2,
                draft: 1,
                archived: 1
            });
        });

        it('counts UNPUBLISHED_BY_BILLING, MODERATED and PURGED in total only (no dedicated field)', async () => {
            // Arrange
            getByOwnerMock.mockResolvedValue(
                ok([
                    { id: 'a1', publicationStatus: PublicationStatusEnum.PUBLISHED },
                    { id: 'u1', publicationStatus: PublicationStatusEnum.UNPUBLISHED_BY_BILLING },
                    { id: 'm1', publicationStatus: PublicationStatusEnum.MODERATED },
                    { id: 'p1', publicationStatus: PublicationStatusEnum.PURGED }
                ])
            );
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert
            expect(body.data.properties).toEqual({
                total: 4,
                published: 1,
                draft: 0,
                archived: 0
            });
        });

        it('scopes the owner query to the authenticated actor id', async () => {
            // Arrange
            const app = buildApp();

            // Act
            await app.request('/dashboard');

            // Assert
            expect(getByOwnerMock).toHaveBeenCalledWith(
                { ownerId: '00000000-0000-0000-0000-000000000010' },
                expect.objectContaining({ id: '00000000-0000-0000-0000-000000000010' })
            );
        });
    });

    describe('unread conversations', () => {
        it('returns the mapped count from getUnreadCount when accommodations exist', async () => {
            // Arrange
            getByOwnerMock.mockResolvedValue(
                ok([{ id: 'a1', publicationStatus: PublicationStatusEnum.PUBLISHED }])
            );
            getUnreadCountMock.mockResolvedValue({ data: { count: 7 }, error: undefined });
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert
            expect(body.data.unreadConversations).toBe(7);
            expect(getUnreadCountMock).toHaveBeenCalledWith(
                expect.objectContaining({ id: '00000000-0000-0000-0000-000000000010' }),
                expect.objectContaining({ actorSide: 'OWNER', accommodationIds: ['a1'] })
            );
        });

        it('returns 0 without calling getUnreadCount when there are no accommodations', async () => {
            // Arrange — default getByOwner returns empty list
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert
            expect(body.data.unreadConversations).toBe(0);
            expect(getUnreadCountMock).not.toHaveBeenCalled();
        });

        it('degrades unread to 0 when getUnreadCount rejects', async () => {
            // Arrange
            getByOwnerMock.mockResolvedValue(
                ok([{ id: 'a1', publicationStatus: PublicationStatusEnum.PUBLISHED }])
            );
            getUnreadCountMock.mockRejectedValue(new Error('conversation service down'));
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert
            expect(res.status).toBe(200);
            expect(body.data.unreadConversations).toBe(0);
        });
    });

    describe('graceful degradation', () => {
        it('returns 200 with zeroed properties when getByOwner rejects', async () => {
            // Arrange
            getByOwnerMock.mockRejectedValue(new Error('db down'));
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert — endpoint degrades, does NOT 500.
            expect(res.status).toBe(200);
            expect(body.data.properties).toEqual({
                total: 0,
                published: 0,
                draft: 0,
                archived: 0
            });
            expect(body.data.unreadConversations).toBe(0);
            // HOS-2424: the zeros are a fallback and must be flagged as such.
            expect(body.data.unavailable).toEqual(['properties', 'unreadConversations']);
        });

        it('flags unreadConversations as unavailable when getUnreadCount fails (HOS-2424)', async () => {
            getByOwnerMock.mockResolvedValue(
                ok([{ id: 'a1', publicationStatus: PublicationStatusEnum.PUBLISHED }])
            );
            getUnreadCountMock.mockRejectedValue(new Error('boom'));
            const res = await buildApp().request('/dashboard');
            const body = await res.json();
            expect(res.status).toBe(200);
            expect(body.data.properties.published).toBe(1);
            expect(body.data.unavailable).toEqual(['unreadConversations']);
        });

        it('reports nothing unavailable when both reads succeed (HOS-2424)', async () => {
            getByOwnerMock.mockResolvedValue(
                ok([{ id: 'a1', publicationStatus: PublicationStatusEnum.PUBLISHED }])
            );
            const res = await buildApp().request('/dashboard');
            const body = await res.json();
            expect(body.data.unavailable).toEqual([]);
        });

        it('returns 200 with zeroed properties when getByOwner returns an error result', async () => {
            // Arrange
            getByOwnerMock.mockResolvedValue({
                data: undefined,
                error: { code: ServiceErrorCode.INTERNAL_ERROR, message: 'boom' }
            });
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert
            expect(res.status).toBe(200);
            expect(body.data.properties).toEqual({
                total: 0,
                published: 0,
                draft: 0,
                archived: 0
            });
        });
    });

    describe('host without the stats entitlement (HOS-2214)', () => {
        it('still answers 200 with counts and unread conversations (pre-trial / floor host)', async () => {
            // Arrange: the effective set grants nothing, as for a pre-trial or floor plan version
            grantedKeys.current = [];
            getByOwnerMock.mockResolvedValue(
                ok([
                    { id: 'a1', publicationStatus: PublicationStatusEnum.PUBLISHED },
                    { id: 'd1', publicationStatus: PublicationStatusEnum.DRAFT }
                ])
            );
            getUnreadCountMock.mockResolvedValue({ data: { count: 3 }, error: undefined });

            // Act
            const res = await buildApp().request('/dashboard');
            const body = await res.json();

            // Assert
            expect(res.status).toBe(200);
            expect(body.data.properties).toEqual({ total: 2, published: 1, draft: 1, archived: 0 });
            expect(body.data.unreadConversations).toBe(3);
            expect(body.data.unavailable).toEqual([]);
        });

        it('does not consult the effective set at all: counts are not statistics', async () => {
            grantedKeys.current = [];
            await buildApp().request('/dashboard');
            expect(effectiveSetMock).not.toHaveBeenCalled();
        });
    });

    describe('plan (HOS-2543)', () => {
        const principal = (over: Record<string, unknown>) => ({
            id: 's1',
            vertical: 'accommodation',
            status: 'ACTIVE',
            plan: { slug: 'basic', name: 'Basic' },
            ...over
        });

        it('returns the catalog plan of the live PRINCIPAL subscription', async () => {
            // Arrange
            readOwnPlanStateMock.mockResolvedValue({
                subscriptions: [principal({})],
                deferredCourtesies: []
            });

            // Act
            const res = await buildApp().request('/dashboard');
            const body = await res.json();

            // Assert
            expect(body.data.plan).toEqual({
                slug: 'basic',
                name: 'Basic',
                status: 'active',
                subscriptionStatus: 'ACTIVE',
                agreement: null,
                serviceEndsAt: null,
                isTrial: false
            });
        });

        it.each([
            ['ACTIVE', 'ACTIVE', 'active'],
            ['GRACE_PERIOD', 'GRACE_PERIOD', 'past_due'],
            ['SUSPENDED', 'SUSPENDED', 'past_due'],
            ['CANCEL_SCHEDULED', 'CANCEL_SCHEDULED', 'cancelled'],
            ['PAUSED', 'PAUSED', 'cancelled'],
            ['CHARGE_DECLINED', 'CHARGE_DECLINED', 'past_due'],
            ['PENDING_AUTHORIZATION', 'PENDING_AUTHORIZATION', 'past_due']
        ])('returns the exact status %s without collapsing it', async (status, expected, coarse) => {
            readOwnPlanStateMock.mockResolvedValue({
                subscriptions: [principal({ status })],
                deferredCourtesies: []
            });
            const body = await (await buildApp().request('/dashboard')).json();
            expect(body.data.plan.subscriptionStatus).toBe(expected);
            expect(body.data.plan.status).toBe(coarse);
        });

        it('never lets an older declined row shadow a live subscription in the same vertical (HOS-2553)', async () => {
            // Arrange: oldest first, as the reader returns them
            readOwnPlanStateMock.mockResolvedValue({
                subscriptions: [
                    principal({ id: 'old-decline', status: 'CHARGE_DECLINED' }),
                    principal({ id: 'paying', status: 'ACTIVE' })
                ],
                deferredCourtesies: []
            });

            // Act
            const body = await (await buildApp().request('/dashboard')).json();

            // Assert
            expect(body.data.plan.subscriptionStatus).toBe('ACTIVE');
            expect(body.data.plan.status).toBe('active');
        });

        it('asks the reader for the unsettled statuses so they never read as no subscription (HOS-2553)', async () => {
            await buildApp().request('/dashboard');
            expect(readOwnPlanStateMock).toHaveBeenCalledWith(
                expect.objectContaining({ includeUnsettled: true })
            );
        });

        it('returns the end of service for a scheduled cancellation', async () => {
            readOwnPlanStateMock.mockResolvedValue({
                subscriptions: [
                    principal({
                        status: 'CANCEL_SCHEDULED',
                        serviceEndsAt: new Date('2026-12-31T00:00:00.000Z')
                    })
                ],
                deferredCourtesies: []
            });
            const body = await (await buildApp().request('/dashboard')).json();
            expect(body.data.plan.serviceEndsAt).toBe('2026-12-31T00:00:00.000Z');
        });

        it('degrades to plan null when the status is not one the card can show', async () => {
            readOwnPlanStateMock.mockResolvedValue({
                subscriptions: [principal({ status: 'ABANDONED' })],
                deferredCourtesies: []
            });
            const body = await (await buildApp().request('/dashboard')).json();
            expect(body.data.plan).toBeNull();
        });

        it('prefers the accommodation principal over another vertical', async () => {
            readOwnPlanStateMock.mockResolvedValue({
                subscriptions: [
                    principal({ id: 'v', vertical: 'venue', plan: { slug: 'v', name: 'Venue' } }),
                    principal({})
                ],
                deferredCourtesies: []
            });
            const body = await (await buildApp().request('/dashboard')).json();
            expect(body.data.plan.slug).toBe('basic');
        });

        it('maps GRACE_PERIOD to past_due', async () => {
            readOwnPlanStateMock.mockResolvedValue({
                subscriptions: [principal({ status: 'GRACE_PERIOD' })],
                deferredCourtesies: []
            });
            const body = await (await buildApp().request('/dashboard')).json();
            expect(body.data.plan.status).toBe('past_due');
        });

        it('returns plan null when there is no live principal', async () => {
            const body = await (await buildApp().request('/dashboard')).json();
            expect(body.data.plan).toBeNull();
        });

        it('degrades to plan null (not 500) when the plan read throws', async () => {
            readOwnPlanStateMock.mockRejectedValue(new Error('db down'));
            const res = await buildApp().request('/dashboard');
            const body = await res.json();
            expect(res.status).toBe(200);
            expect(body.data.plan).toBeNull();
            expect(body.data.planUnavailable).toBe(true);
        });

        it('keeps planUnavailable false when the read succeeds, with or without a plan', async () => {
            const none = await (await buildApp().request('/dashboard')).json();
            expect(none.data.plan).toBeNull();
            expect(none.data.planUnavailable).toBe(false);

            readOwnPlanStateMock.mockResolvedValue({
                subscriptions: [principal({})],
                deferredCourtesies: []
            });
            const some = await (await buildApp().request('/dashboard')).json();
            expect(some.data.planUnavailable).toBe(false);
        });
    });

    describe('response shape', () => {
        it('returns the full HostDashboardResponse shape', async () => {
            // Arrange
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert
            expect(body.data).toBeDefined();
            // properties block
            expect(body.data.properties).toBeTypeOf('object');
            expect(body.data.properties.total).toBeTypeOf('number');
            expect(body.data.properties.published).toBeTypeOf('number');
            expect(body.data.properties.draft).toBeTypeOf('number');
            expect(body.data.properties.archived).toBeTypeOf('number');

            // plan block (nullable)
            expect(body.data).toHaveProperty('plan');
            if (body.data.plan !== null) {
                expect(body.data.plan.slug).toBeTypeOf('string');
                expect(body.data.plan.name).toBeTypeOf('string');
                expect(
                    new Set(['active', 'trial', 'cancelled', 'expired', 'past_due']).has(
                        body.data.plan.status
                    )
                ).toBe(true);
                expect(body.data.plan.isTrial).toBeTypeOf('boolean');
            }

            // unreadConversations
            expect(body.data.unreadConversations).toBeTypeOf('number');
            expect(body.data.unreadConversations).toBe(0);
        });

        it('returns non-negative integers for all numeric fields', async () => {
            // Arrange
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');
            const body = await res.json();

            // Assert
            expect(body.data.properties.total).toBeGreaterThanOrEqual(0);
            expect(body.data.properties.published).toBeGreaterThanOrEqual(0);
            expect(body.data.properties.draft).toBeGreaterThanOrEqual(0);
            expect(body.data.properties.archived).toBeGreaterThanOrEqual(0);
            expect(body.data.unreadConversations).toBeGreaterThanOrEqual(0);
        });
    });

    describe('route registration', () => {
        it('route is mountable at the real API path', async () => {
            // Arrange
            const app = buildApp();

            // Act
            const res = await app.request('/dashboard');

            // Assert
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data.properties).toBeDefined();
        });
    });
});
