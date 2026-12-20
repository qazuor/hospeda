import {
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enforceListingAccess } from '../../src/middlewares/listing-access';
import type { AppBindings } from '../../src/types';
import { createGuestActor } from '../../src/utils/actor';
import { apiLogger } from '../../src/utils/logger';
import { handleRouteError } from '../../src/utils/response-helpers';
import { createProtectedRoute } from '../../src/utils/route-factory-tiered';
import { z } from '../../src/utils/zod';

vi.mock(
    '@repo/service-core',
    async (importOriginal) => await importOriginal<Record<string, unknown>>()
);

const mocks = vi.hoisted(() => ({
    loadFacts: vi.fn(),
    coverage: vi.fn(),
    effectiveSet: vi.fn(),
    preTrialDraftLimits: vi.fn(),
    listingLimitDelta: vi.fn(),
    subscribeDestination: vi.fn()
}));
vi.mock('../../src/services/listing-publication/subscribe-destination.service', () => ({
    resolveSubscribeDestinationForUser: (...args: unknown[]) => mocks.subscribeDestination(...args)
}));
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mocks.loadFacts,
        billing: { coverage: mocks.coverage },
        effectiveSet: mocks.effectiveSet,
        preTrialDraftLimits: mocks.preTrialDraftLimits,
        listingLimitDelta: mocks.listingLimitDelta
    })
}));

const OWNER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const vertical = VerticalEnum.ACCOMMODATION;

function appFor(args: {
    actorId?: string;
    permissions?: PermissionEnum[];
    tier?: 'protected' | 'admin';
    operation?: 'EDIT' | 'PUBLISH' | 'UNPUBLISH' | 'DELETE' | 'WRITE_ABOUT_LISTING';
    listingSection?: { id: string; intent: 'read' | 'write' | 'delete' };
    administrativeAction?: 'ACC_15' | 'ACC_23';
    limit?: number;
    guest?: boolean;
}) {
    const app = new Hono<AppBindings>();
    const requested = args.limit;
    app.get('/:id', async (c) => {
        c.set(
            'actor',
            args.guest
                ? createGuestActor()
                : {
                      id: args.actorId ?? OWNER,
                      roles: [RoleEnum.ADMIN],
                      permissions: args.permissions ?? [],
                      emailVerified: true
                  }
        );
        try {
            await enforceListingAccess({
                ctx: c,
                params: { id: c.req.param('id') },
                config: {
                    vertical: args.listingSection ? VerticalEnum.VENUE : vertical,
                    operation: args.operation ?? 'EDIT',
                    listingSection: args.listingSection,
                    administrativeAction: args.administrativeAction,
                    limit:
                        requested === undefined
                            ? undefined
                            : async () => ({ key: 'max_photos_per_accommodation', requested })
                },
                tier: args.tier ?? 'protected'
            });
            return c.json(c.get('listingAccess'));
        } catch (error) {
            return handleRouteError(error, c);
        }
    });
    app.get('/ownership/missing', (c) =>
        handleRouteError(new HTTPException(404, { message: 'accommodation not found' }), c)
    );
    return app;
}

async function probe(app: Hono<AppBindings>, path = `/${LISTING}`) {
    const response = await app.request(path);
    const body = await response.json();
    return { status: response.status, body };
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadFacts.mockResolvedValue({
        facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.PUBLISHED },
        ownerId: OWNER
    });
    mocks.coverage.mockResolvedValue({ covered: false, sources: [{ type: 'BASE' }] });
    mocks.preTrialDraftLimits.mockResolvedValue(new Map());
    mocks.listingLimitDelta.mockResolvedValue([]);
    mocks.subscribeDestination.mockResolvedValue({
        destination: 'CHECKOUT',
        reason: 'USER_ALREADY_HAS_TRIAL_ROW'
    });
    mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: []
        })
    );
});

describe('AC:V5:9 listing access HTTP mapping', () => {
    it('maps SECTION_ABSENT to owner 409 details and foreign 404', async () => {
        mocks.loadFacts.mockResolvedValue({
            facts: {
                ownerId: OWNER,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines: ['nightlife']
            },
            ownerId: OWNER
        });
        const owner = await probe(appFor({ listingSection: { id: 'menu', intent: 'write' } }));
        expect(owner.status).toBe(409);
        expect(owner.body.error).toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            details: { reason: 'SECTION_ABSENT', section: 'menu' }
        });
        const foreign = await probe(
            appFor({
                actorId: ADMIN,
                operation: 'WRITE_ABOUT_LISTING',
                listingSection: { id: 'menu', intent: 'write' }
            })
        );
        expect(foreign.status).toBe(404);
    });

    it('createProtectedRoute rejects an unknown declared section at construction', () => {
        expect(() =>
            createProtectedRoute({
                method: 'get',
                path: '/invalid-section',
                summary: 'invalid',
                description: 'invalid',
                tags: ['test'],
                requestParams: { id: z.string() },
                responseSchema: z.object({ ok: z.boolean() }),
                listingAccess: {
                    vertical: VerticalEnum.VENUE,
                    operation: 'READ_OWN',
                    listingSection: { id: 'notInCatalog', intent: 'read' }
                },
                handler: async () => ({ ok: true })
            })
        ).toThrow(/Unknown listing section/);
        expect(() =>
            createProtectedRoute({
                method: 'get',
                path: '/invalid-trait',
                summary: 'invalid',
                description: 'invalid',
                tags: ['test'],
                requestParams: { id: z.string() },
                responseSchema: z.object({ ok: z.boolean() }),
                listingAccess: {
                    vertical: VerticalEnum.VENUE,
                    operation: 'READ_OWN',
                    sectionTraits: ['notInCatalog']
                },
                handler: async () => ({ ok: true })
            })
        ).toThrow(/Unknown listing section trait/);
    });
    it('maps UNAUTHENTICATED for the API guest to 401 before reading coverage', async () => {
        const result = await probe(appFor({ guest: true }));
        expect(result.status).toBe(401);
        expect(result.body.error).toMatchObject({ code: ServiceErrorCode.UNAUTHORIZED });
        expect(mocks.coverage).not.toHaveBeenCalled();
        expect(mocks.effectiveSet).not.toHaveBeenCalled();
    });

    it('maps NOT_FOUND to the identical ownership 404 body', async () => {
        mocks.loadFacts.mockResolvedValue({ facts: null, ownerId: null });
        const app = appFor({});
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
        const missing = await probe(app);
        const ownership = await probe(app, '/ownership/missing');
        vi.useRealTimers();
        expect(missing.status).toBe(404);
        expect(missing.body).toEqual(ownership.body);
    });

    it('maps FORBIDDEN on an admin foreign write without the action permission', async () => {
        const result = await probe(appFor({ actorId: ADMIN, tier: 'admin' }));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({ code: ServiceErrorCode.FORBIDDEN });
    });

    it('maps NO_COVERAGE with public details', async () => {
        mocks.coverage.mockResolvedValue({ covered: false, sources: [] });
        const result = await probe(appFor({}));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: null, reason: 'NO_COVERAGE' }
        });
    });

    it('HOS-2244: an owner with no plan unpublishes (200) but is refused editing and publishing', async () => {
        // Arrange: no coverage source and an empty effective set
        mocks.coverage.mockResolvedValue({ covered: false, sources: [] });

        // Act
        const unpublish = await probe(appFor({ operation: 'UNPUBLISH' }));
        const edit = await probe(appFor({ operation: 'EDIT' }));
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        const publish = await probe(appFor({ operation: 'PUBLISH' }));

        // Assert
        expect(unpublish.status).toBe(200);
        expect(edit.status).toBe(403);
        expect(publish.status).toBe(403);
    });

    it('HOS-2244: a stranger still gets the ownership 404 on UNPUBLISH', async () => {
        mocks.coverage.mockResolvedValue({ covered: false, sources: [] });
        const result = await probe(appFor({ actorId: ADMIN, operation: 'UNPUBLISH' }));
        expect(result.status).toBe(404);
    });

    it('maps NO_CAPABILITY with its key', async () => {
        const result = await probe(appFor({}));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'edit_accommodation_info' }
        });
    });

    it('maps a PUBLISH denial without commercial coverage to PB1 subscription_required', async () => {
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        const result = await probe(appFor({ operation: 'PUBLISH' }));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.FORBIDDEN,
            message: 'subscription_required'
        });
    });

    it('keeps PUBLISH denied when resolving the subscribe destination fails', async () => {
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        mocks.subscribeDestination.mockRejectedValue(new Error('reader unavailable'));
        const logSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);
        try {
            const result = await probe(appFor({ operation: 'PUBLISH' }));
            expect(result.status).toBe(403);
            expect(result.body.error).toMatchObject({
                code: ServiceErrorCode.FORBIDDEN,
                message: 'subscription_required'
            });
            expect(logSpy).toHaveBeenCalledWith(
                expect.objectContaining({ userId: OWNER, vertical, error: 'reader unavailable' }),
                'Failed to resolve listing publication subscribe destination'
            );
        } finally {
            logSpy.mockRestore();
        }
    });

    it('maps a PUBLISH denial to no_plans_available only when the canonical destination has no plans', async () => {
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        mocks.subscribeDestination.mockResolvedValue({ destination: 'NO_PLANS_AVAILABLE' });
        const result = await probe(appFor({ operation: 'PUBLISH' }));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.FORBIDDEN,
            message: 'no_plans_available'
        });
        expect(mocks.subscribeDestination).toHaveBeenCalledWith({ userId: OWNER, vertical });
    });

    it('keeps ENTITLEMENT_REQUIRED when covered but missing the PUBLISH capability', async () => {
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: true,
                inheritsTouristVip: false,
                entries: []
            })
        );
        const result = await probe(appFor({ operation: 'PUBLISH' }));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            message: 'Entitlement required'
        });
    });

    it('keeps EDIT denials as ENTITLEMENT_REQUIRED without commercial coverage', async () => {
        const result = await probe(appFor({ operation: 'EDIT' }));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            message: 'Entitlement required'
        });
    });

    it('maps LIMIT_REACHED with requested minus one and the subject limit', async () => {
        mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                    { key: 'max_photos_per_accommodation', value: 10, strategy: 'MAX' }
                ]
            })
        );
        const result = await probe(appFor({ limit: 11 }));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { limitKey: 'max_photos_per_accommodation', currentCount: 10, maxAllowed: 10 }
        });
    });
});

describe('HOS-2669 a per-listing add-on adds capacity to its own listing only', () => {
    const OTHER_LISTING = '44444444-4444-4444-8444-444444444444';

    beforeEach(() => {
        mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: true,
                inheritsTouristVip: false,
                entries: [
                    { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                    { key: 'max_photos_per_accommodation', value: 10, strategy: 'SUM' }
                ]
            })
        );
        mocks.listingLimitDelta.mockImplementation(async ({ listingId }: { listingId: string }) =>
            listingId === LISTING
                ? [{ key: 'max_photos_per_accommodation', value: 5, strategy: 'SUM' }]
                : []
        );
    });

    it('lets the listing the add-on was bought for go past the plan cap', async () => {
        const result = await probe(appFor({ limit: 15 }));
        expect(result.status).toBe(200);
        expect(mocks.listingLimitDelta).toHaveBeenCalledWith(
            expect.objectContaining({ listingId: LISTING, key: 'max_photos_per_accommodation' })
        );
    });

    it('still refuses it above plan cap plus its own grant', async () => {
        const result = await probe(appFor({ limit: 16 }));
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { maxAllowed: 15 }
        });
    });

    it('keeps another listing of the same owner at the plan cap', async () => {
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.PUBLISHED },
            ownerId: OWNER
        });
        const result = await probe(appFor({ limit: 11 }), `/${OTHER_LISTING}`);
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { maxAllowed: 10 }
        });
    });
});

describe('HOS-1721 pre-trial host adds photos to their own DRAFT', () => {
    it('lets a pre-trial owner with empty limits upload the main photo of their DRAFT', async () => {
        // Arrange: the staging floor set — no limits at all.
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        mocks.preTrialDraftLimits.mockResolvedValue(
            new Map([['max_photos_per_accommodation', 15]])
        );
        // Act
        const result = await probe(appFor({ limit: 1 }));
        // Assert
        expect(result.status).toBe(200);
        expect(result.body).toEqual({
            subjectId: OWNER,
            evaluatedSteps: [4, 5, 7],
            businessLines: [],
            // No administrative action ran on this own edit (ACC:27, HOS-1875).
            administrativeAction: null
        });
        expect(mocks.preTrialDraftLimits).toHaveBeenCalledWith({ userId: OWNER, vertical });
    });

    it('caps the DRAFT gallery at what the trial will grant', async () => {
        // Arrange
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        mocks.preTrialDraftLimits.mockResolvedValue(
            new Map([['max_photos_per_accommodation', 15]])
        );
        // Act
        const result = await probe(appFor({ limit: 16 }));
        // Assert
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { limitKey: 'max_photos_per_accommodation', currentCount: 15, maxAllowed: 15 }
        });
    });

    it('keeps the photo limit at 0 for a DRAFT owner who is not pre-trial', async () => {
        // Arrange: the port answers nothing (expired trial, no title).
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        // Act
        const result = await probe(appFor({ limit: 1 }));
        // Assert
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { limitKey: 'max_photos_per_accommodation', currentCount: 0, maxAllowed: 0 }
        });
    });
});

describe('TEST:3.12:2 listings with an impossible empty business line set', () => {
    it('blocks a non-common section write but allows a basic-info edit', async () => {
        const { getDomainCounters, resetMetrics } = await import('../../src/middlewares/metrics');
        resetMetrics();
        const errorLog = vi.spyOn(apiLogger, 'error');
        mocks.loadFacts.mockResolvedValue({
            facts: {
                ownerId: OWNER,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines: [],
                type: 'RESTAURANT'
            },
            ownerId: OWNER
        });
        const putMenu = await probe(appFor({ listingSection: { id: 'menu', intent: 'write' } }));
        expect(putMenu.status).toBe(500);
        expect(putMenu.body.error.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(getDomainCounters()['listing_empty_business_lines_total{result=failure}']).toBe(1);
        // The body carries no `type`: the log must fall back to the persisted
        // row value the port read from `loadFacts`, never `null`.
        expect(errorLog).toHaveBeenCalledWith(
            { vertical: VerticalEnum.VENUE, id: LISTING, type: 'RESTAURANT' },
            expect.stringContaining('no business lines')
        );

        mocks.effectiveSet.mockResolvedValueOnce(
            rehydrateEffectiveSet({
                version: 1,
                userId: OWNER,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }]
            })
        );
        const basicInfo = await probe(appFor({}));
        expect(basicInfo.status).toBe(200);
        errorLog.mockRestore();
    });
});

describe('AC:V5:8 foreign listing subject', () => {
    it('hides a protected foreign write without the action permission', async () => {
        const result = await probe(appFor({ actorId: ADMIN }));
        expect(result.status).toBe(404);
        expect(result.body.error).toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
    });

    it('uses the owner for coverage and effective set when the admin holds action 15', async () => {
        mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }]
            })
        );
        const result = await probe(
            appFor({
                actorId: ADMIN,
                tier: 'admin',
                permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT]
            })
        );
        expect(result.status).toBe(200);
        expect(result.body).toMatchObject({ subjectId: OWNER, evaluatedSteps: [3, 4, 5, 6] });
        expect(mocks.coverage).toHaveBeenCalledWith({ userId: OWNER, vertical });
        expect(mocks.effectiveSet).toHaveBeenCalledWith({ userId: OWNER, vertical });
    });

    it('keeps owner actions outside the administrative branch', async () => {
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.DRAFT },
            ownerId: OWNER
        });
        const result = await probe(
            appFor({ permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT] })
        );
        expect(result.status).toBe(200);
        expect(result.body).toMatchObject({ subjectId: OWNER, evaluatedSteps: [4, 5] });
    });
});

describe('AC:V5:26 route capabilities on the subject', () => {
    it('passes capabilities array as requiredKeys to the resolver', async () => {
        mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' as const }]
            })
        );
        const app = new Hono<AppBindings>();
        app.get('/:id', async (c) => {
            c.set('actor', {
                id: OWNER,
                roles: [RoleEnum.ADMIN],
                permissions: [],
                emailVerified: true
            });
            try {
                await enforceListingAccess({
                    ctx: c,
                    params: { id: c.req.param('id') },
                    config: {
                        vertical,
                        operation: 'EDIT',
                        capabilities: ['can_use_calendar']
                    },
                    tier: 'protected',
                    body: {}
                });
                return c.json(c.get('listingAccess'));
            } catch (error) {
                return handleRouteError(error, c);
            }
        });
        const result = await probe(app);
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'can_use_calendar' }
        });
    });

    it('capabilities function receives body and resolves requiredKeys', async () => {
        mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' as const }]
            })
        );
        let capturedBody: Record<string, unknown> | undefined;
        const app = new Hono<AppBindings>();
        app.get('/:id', async (c) => {
            c.set('actor', {
                id: OWNER,
                roles: [RoleEnum.ADMIN],
                permissions: [],
                emailVerified: true
            });
            try {
                await enforceListingAccess({
                    ctx: c,
                    params: { id: c.req.param('id') },
                    config: {
                        vertical,
                        operation: 'EDIT',
                        capabilities: ({ body }) => {
                            capturedBody = body;
                            return body && 'photo' in body ? ['can_use_calendar'] : [];
                        }
                    },
                    tier: 'protected',
                    body: { photo: true }
                });
                return c.json(c.get('listingAccess'));
            } catch (error) {
                return handleRouteError(error, c);
            }
        });
        const result = await probe(app);
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'can_use_calendar' }
        });
        expect(capturedBody).toEqual({ photo: true });
    });

    it('no capabilities: no requiredKeys passed', async () => {
        const app = new Hono<AppBindings>();
        app.get('/:id', async (c) => {
            c.set('actor', {
                id: OWNER,
                roles: [RoleEnum.ADMIN],
                permissions: [],
                emailVerified: true
            });
            try {
                await enforceListingAccess({
                    ctx: c,
                    params: { id: c.req.param('id') },
                    config: { vertical, operation: 'EDIT' },
                    tier: 'protected',
                    body: undefined
                });
                return c.json(c.get('listingAccess'));
            } catch (error) {
                return handleRouteError(error, c);
            }
        });
        const result = await probe(app);
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'edit_accommodation_info' }
        });
    });
});

describe('TEST:V8a:9 each listing administrative action asks for its own permission', () => {
    const P15 = 'LISTING_FOREIGN_CONTENT_EDIT';
    const P23 = 'LISTING_PURGE_ON_REQUEST';
    it.each([
        ['an ACC_23 route to the 15 holder', ADMIN, 'DELETE', 'ACC_23', P15],
        ['an ACC_15 route asked to DELETE', ADMIN, 'DELETE', 'ACC_15', P15],
        ['an EDIT route to the 23 holder', ADMIN, 'EDIT', undefined, P23],
        ['ACC_23 on the actor own listing', OWNER, 'DELETE', 'ACC_23', P23]
    ] as const)('refuses %s with 403 before coverage', async (_label, actorId, operation, action, permission) => {
        const app = appFor({
            actorId,
            tier: 'admin',
            operation,
            administrativeAction: action,
            permissions: [PermissionEnum[permission]]
        });
        const result = await probe(app);
        expect(result.status).toBe(403);
        expect(result.body.error).toMatchObject({ code: ServiceErrorCode.FORBIDDEN });
        expect(mocks.coverage).not.toHaveBeenCalled();
        expect(mocks.effectiveSet).not.toHaveBeenCalled();
    });

    it('lets an admin holding the action 23 permission purge with the owner as subject', async () => {
        mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [{ key: 'recover_own_listing', value: 1, strategy: 'MAX' }]
            })
        );
        const app = appFor({
            actorId: ADMIN,
            tier: 'admin',
            operation: 'DELETE',
            administrativeAction: 'ACC_23',
            permissions: [PermissionEnum.LISTING_PURGE_ON_REQUEST]
        });
        const result = await probe(app);
        expect(result.status).toBe(200);
        expect(result.body).toMatchObject({ subjectId: OWNER });
        expect(result.body.evaluatedSteps).toContain(3);
        expect(mocks.effectiveSet).toHaveBeenCalledWith({ userId: OWNER, vertical });
    });
});
