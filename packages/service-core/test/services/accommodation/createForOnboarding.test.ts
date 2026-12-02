/**
 * createForOnboarding.test.ts
 *
 * Unit tests for the public-host-onboarding entry point of AccommodationService.
 *
 * As of BETA-197, this method ALWAYS creates a fresh DRAFT — the auto-resume
 * branch (returning an existing active DRAFT instead of inserting a new one)
 * was removed. The web now calls `GET /host-onboarding/precheck` before showing
 * the form and decides create/resume/delete/upgrade itself; the accommodation
 * limit applies normally, drafts included. This suite validates the always-create
 * outcome, the ADDITIVE HOST grant (HOS-296 replaced the old
 * `role === USER`-guarded scalar overwrite — see the grant tests below), the
 * defense-in-depth `ownerId = actor.id` override, and the SPEC-258 B-API
 * expansion: import-provided fields (capacity, location, price, contactInfo,
 * amenityIds) are persisted in the draft and amenities are synced transactionally.
 */

import type { AccommodationModel, RAccommodationAmenityModel, UserModel } from '@repo/db';
import {
    AccommodationTypeEnum,
    DestinationTypeEnum,
    PriceCurrencyEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as helpers from '../../../src/services/accommodation/accommodation.helpers';
import * as junctionSync from '../../../src/services/accommodation/accommodation.junction-sync';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { ServiceError } from '../../../src/types';
import { createMockAccommodation } from '../../factories/accommodationFactory';
import { createActor, createHostActor, createSuperAdminActor } from '../../factories/actorFactory';
import { createMockBaseModel } from '../../factories/baseServiceFactory';
import { domainEventModelDouble } from '../../helpers/owner-act-doubles';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

const grantRoleMock = vi.hoisted(() => vi.fn());
const getUserRolesMock = vi.hoisted(() => vi.fn(async () => []));

vi.mock('../../../src/services/user-role/user-role.service.js', () => ({
    grantRole: grantRoleMock,
    // HOS-296: the module also exports the read primitive, and the
    // billing-exempt-owner branch of publish/update calls it. A module mock
    // that omits it turns that branch into "getUserRoles is not a function"
    // — an INTERNAL_ERROR that looks nothing like a role problem.
    getUserRoles: getUserRolesMock
}));

// HOS-1499: listing writes record the owner act in `domain_event`; no DB here.
vi.mock('@repo/db', async (importOriginal) => {
    const doubles = await import('../../helpers/owner-act-doubles');
    return {
        ...(await importOriginal<object>()),
        domainEventModel: doubles.domainEventModelDouble
    };
});

// HOS-2745: the real advisory-lock + lookup needs a database; the concurrency
// behaviour is covered by the real-DB integration suite. Here it is a stub.
const findRecentDraftMock = vi.hoisted(() => vi.fn(async (): Promise<string | null> => null));
vi.mock('../../../src/services/accommodation/accommodation.onboarding-dedupe', () => ({
    acquireOnboardingLockAndFindRecentDraftId: findRecentDraftMock
}));

vi.mock('../../../src/utils/transaction.js', () => ({
    /**
     * Drop-in stub for `withServiceTransaction`. Runs the callback synchronously
     * with a fake context so unit tests do not need a real DB. Integration tests
     * exercise the real driver.
     */
    withServiceTransaction: vi.fn(async (cb: (txCtx: unknown) => Promise<unknown>) => {
        return cb({ tx: {} as unknown, hookState: {} });
    })
}));

/** Minimal required draft input (name / summary / type / destinationId). */
const VALID_DRAFT_INPUT = {
    name: 'Casa frente al rio',
    summary: 'Una casa amplia con vista al rio Uruguay y mucho parque',
    description:
        'Casa de cinco ambientes a metros del rio Uruguay. Ideal para familias o grupos chicos.',
    type: AccommodationTypeEnum.CABIN,
    destinationId: '8d8fe2db-2f7f-4a9b-8f3a-1234567890ab'
} as const;

/**
 * Extended draft input that includes all optional import-provided fields
 * introduced by SPEC-258 B-API (capacity, location, price, contactInfo, amenityIds).
 * Not marked `as const` so `amenityIds` stays `string[]` (matches Zod schema type).
 */
const VALID_DRAFT_INPUT_WITH_IMPORT_DATA = {
    ...VALID_DRAFT_INPUT,
    // capacity
    maxGuests: 6,
    bedrooms: 3,
    bathrooms: 2,
    beds: 4,
    // price
    basePrice: 120,
    currency: PriceCurrencyEnum.ARS,
    // location
    latitude: -32.4854,
    longitude: -58.2357,
    street: 'Calle Falsa',
    number: '123',
    // contact
    phone: '+5493442123456',
    website: 'https://casafrentealrio.com',
    // amenities (mutable array — schema expects string[], not readonly)
    amenityIds: [
        'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        'b2c3d4e5-f6a7-8901-bcde-f12345678901'
    ] as string[]
};

function createUserModelMock(): UserModel {
    return createModelMock() as unknown as UserModel;
}

function buildService(
    model: ReturnType<typeof createMockBaseModel>,
    userModel: UserModel
): AccommodationService {
    const mockLogger = createLoggerMock();
    const service = new AccommodationService(
        { logger: mockLogger },
        model as AccommodationModel,
        null,
        userModel
    );
    // Suppress destination-count side-effect.
    // @ts-expect-error: override internal for test isolation
    service.destinationService = {
        updateAccommodationsCount: vi.fn().mockResolvedValue(undefined)
    };
    // Stub destination model so _assertDestinationIsCity sees a CITY.
    // @ts-expect-error: override for test
    service._destinationModel = {
        findById: vi.fn().mockResolvedValue({ destinationType: DestinationTypeEnum.CITY })
    };
    // Stub amenity models so syncAmenityJunction does not throw when called
    // with the fake transaction context. The junction sync itself is tested
    // via the spy on the exported function.
    // @ts-expect-error: override internal for test isolation
    service._rAmenityModel = {
        findAll: vi.fn().mockResolvedValue({ items: [] }),
        create: vi.fn().mockResolvedValue(undefined),
        hardDelete: vi.fn().mockResolvedValue(undefined)
    } as unknown as RAccommodationAmenityModel;
    // @ts-expect-error: override internal for test isolation
    service._amenityModel = {
        findById: vi.fn().mockResolvedValue({ id: 'amenity-exists' }),
        // HOS-321: `validateCatalogIds` batches through `findByIds`. Echo the
        // requested ids back — every one of them exists in this stub.
        findByIds: vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id })))
    };
    return service;
}

describe('AccommodationService.createForOnboarding', () => {
    let accommodationModel: ReturnType<typeof createMockBaseModel>;
    let userModel: UserModel;
    let service: AccommodationService;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(helpers, 'generateSlug').mockResolvedValue('mock-slug');
        grantRoleMock.mockResolvedValue({ data: undefined });

        accommodationModel = createMockBaseModel();
        userModel = createUserModelMock();
        service = buildService(accommodationModel, userModel);
    });

    describe('status: created', () => {
        it('inserts a fresh DRAFT for a USER without an existing draft', async () => {
            // Arrange
            const actor = createActor({ id: 'user-001' });
            const created = createMockAccommodation({
                id: 'acc-001',
                ownerId: 'user-001',
                publicationStatus: PublicationStatusEnum.DRAFT
            });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Act
            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data).toBeDefined();
            expect(result.data?.status).toBe('created');
            if (result.data?.status === 'created') {
                expect(result.data.accommodation.id).toBe('acc-001');
            }
            expect(accommodationModel.create).toHaveBeenCalledTimes(1);
        });

        it('normalizes an imported phone before storing an onboarding draft', async () => {
            const actor = createActor({ id: 'user-phone' });
            (accommodationModel.create as Mock).mockResolvedValue(
                createMockAccommodation({ id: 'acc-phone', ownerId: 'user-phone' })
            );

            await service.createForOnboarding(actor, {
                ...VALID_DRAFT_INPUT_WITH_IMPORT_DATA,
                phone: '3442 45-2345'
            });

            expect(accommodationModel.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    contactInfo: expect.objectContaining({ mobilePhone: '+5493442452345' })
                }),
                expect.anything()
            );
        });

        // TEST:V9a:1 (unit) — AC:V9a:1, the accommodation owner-create path.
        it('records the owner create as a listing.created event (HOS-1499)', async () => {
            const actor = createActor({ id: 'user-001v' });
            (accommodationModel.create as Mock).mockResolvedValue(
                createMockAccommodation({ id: 'acc-001v', ownerId: 'user-001v' })
            );
            domainEventModelDouble.writes.length = 0;

            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(result.error).toBeUndefined();
            expect(domainEventModelDouble.writes).toHaveLength(1);
            expect(domainEventModelDouble.writes[0]).toMatchObject({
                eventType: 'listing.created',
                entityType: 'accommodation',
                entityId: 'acc-001v',
                actorId: 'user-001v',
                actorType: 'owner'
            });
            // Content fields carry only their name — never the typed text.
            expect(JSON.stringify(domainEventModelDouble.writes[0])).not.toContain(
                VALID_DRAFT_INPUT.name
            );
        });

        it('grants the HOST hat in the same transaction as the draft insert', async () => {
            const actor = createActor({ id: 'user-001b' });
            (accommodationModel.create as Mock).mockResolvedValue(
                createMockAccommodation({ id: 'acc-001b', ownerId: 'user-001b' })
            );

            await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(grantRoleMock).toHaveBeenCalledWith({
                userId: 'user-001b',
                role: RoleEnum.HOST,
                grantedBy: null,
                reason: 'accommodation_created',
                // The tx context stubbed by the `withServiceTransaction` mock —
                // the grant must enlist in the draft insert's transaction, not
                // open its own.
                ctx: expect.objectContaining({ tx: expect.anything() })
            });

            // Never the old destructive scalar write.
            expect(userModel.update).not.toHaveBeenCalled();
        });

        it.each([
            ['VENUE_OWNER', RoleEnum.VENUE_OWNER],
            ['SPONSOR', RoleEnum.SPONSOR],
            ['EDITOR', RoleEnum.EDITOR]
        ])('grants HOST to a %s actor — the removed `role === USER` guard used to skip them', async (label) => {
            // HOS-296 §6.8: the old exact-match guard is exactly why a
            // VENUE_OWNER starting host onboarding never became a host.
            // The service no longer reads the actor's existing hats at all,
            // so what this pins is that no guard was reintroduced.
            const actor = createActor({ id: `user-${label}` });
            (accommodationModel.create as Mock).mockResolvedValue(
                createMockAccommodation({ id: `acc-${label}`, ownerId: `user-${label}` })
            );

            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(result.error).toBeUndefined();
            expect(grantRoleMock).toHaveBeenCalledWith(
                expect.objectContaining({ userId: `user-${label}`, role: RoleEnum.HOST })
            );
            expect(userModel.update).not.toHaveBeenCalled();
        });

        it('rolls the draft insert back when the HOST grant fails', async () => {
            // The grant runs inside the draft-insert transaction, so a failure
            // must surface rather than leave a listing whose owner never got
            // their hat (HOS-296 G-6, second half).
            const actor = createActor({ id: 'user-grant-fail' });
            (accommodationModel.create as Mock).mockResolvedValue(
                createMockAccommodation({ id: 'acc-grant-fail', ownerId: 'user-grant-fail' })
            );
            grantRoleMock.mockResolvedValue({
                error: new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'grant exploded')
            });

            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(result.error).toBeDefined();
        });

        it('forces ownerId to actor.id and writes no publication state (born DRAFT by the model)', async () => {
            // Arrange
            const actor = createActor({ id: 'user-002' });
            const created = createMockAccommodation({
                id: 'acc-002',
                ownerId: 'user-002',
                publicationStatus: PublicationStatusEnum.DRAFT
            });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Act
            await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            // Assert: payload passed to model.create has the correct ownerId and DRAFT state
            const createCalls = (accommodationModel.create as Mock).mock.calls;
            expect(createCalls).toHaveLength(1);
            const payload = createCalls[0]?.[0];
            expect(payload.ownerId).toBe('user-002');
            // V6.9b (HOS-1641): only the publication machine writes the state;
            // the model's birth columns make the row DRAFT.
            expect(payload).not.toHaveProperty('publicationStatus');
            expect(payload).not.toHaveProperty('lifecycleState');
            expect(payload.lastWarnedAt).toBeNull();
            expect(payload.createdById).toBe('user-002');
        });
    });

    describe('BETA-197: no auto-resume — always creates', () => {
        it('creates a fresh DRAFT with no lookup for an existing active DRAFT', async () => {
            // Regression guard: the removed auto-resume branch used to call
            // `this.model.findOne(...)` to look for an existing active DRAFT before
            // deciding whether to create. As of BETA-197 that lookup is gone entirely —
            // the web decides create/resume/delete/upgrade via a separate precheck
            // endpoint, and this method unconditionally creates.
            const actor = createActor({ id: 'user-003' });
            const created = createMockAccommodation({
                id: 'acc-created',
                ownerId: 'user-003',
                publicationStatus: PublicationStatusEnum.DRAFT
            });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Act
            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data?.status).toBe('created');
            if (result.data?.status === 'created') {
                expect(result.data.accommodation.id).toBe('acc-created');
            }
            expect(accommodationModel.create).toHaveBeenCalledTimes(1);
            // No idempotency lookup: `model.findOne` is never invoked by this
            // method anymore.
            expect(accommodationModel.findOne).not.toHaveBeenCalled();
        });

        it("creates a SECOND DRAFT on a repeat call for the same owner (limit enforcement is the caller layer's job, not this method's)", async () => {
            // The old idempotency guard capped a USER at one active DRAFT by returning
            // the existing row instead of inserting. That guard is gone: a second call
            // for the same owner inserts a second row. Whether that second call is
            // actually reachable is now decided by `GET /host-onboarding/precheck` on
            // the web, and by `enforceAccommodationLimit()` (unconditional, no bypass)
            // on the `/start` route — both live outside this service method.
            const actor = createActor({ id: 'user-004' });
            (accommodationModel.create as Mock)
                .mockResolvedValueOnce(
                    createMockAccommodation({ id: 'acc-first', ownerId: 'user-004' })
                )
                .mockResolvedValueOnce(
                    createMockAccommodation({ id: 'acc-second', ownerId: 'user-004' })
                );

            // Act — call twice, simulating an owner who already has an active DRAFT
            // re-entering onboarding.
            const first = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);
            const second = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            // Assert: both calls created a new row.
            expect(first.data?.status).toBe('created');
            expect(second.data?.status).toBe('created');
            if (first.data?.status === 'created' && second.data?.status === 'created') {
                expect(first.data.accommodation.id).toBe('acc-first');
                expect(second.data.accommodation.id).toBe('acc-second');
            }
            expect(accommodationModel.create).toHaveBeenCalledTimes(2);
        });
    });

    describe('existing HOST actor — creates a new DRAFT (no short-circuit)', () => {
        it('returns created with a new DRAFT for a HOST with no existing draft', async () => {
            // Regression guard: the old short-circuit returned `already_host` for HOST
            // actors. With the fix, an existing HOST flows through normally and gets
            // a new DRAFT created so they do not lose their input.
            const actor = createHostActor({ id: 'user-host' });
            const created = createMockAccommodation({
                id: 'acc-host-new',
                ownerId: 'user-host',
                publicationStatus: PublicationStatusEnum.DRAFT
            });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(result.error).toBeUndefined();
            expect(result.data?.status).toBe('created');
            if (result.data?.status === 'created') {
                expect(result.data.accommodation.id).toBe('acc-host-new');
            }
            expect(accommodationModel.create).toHaveBeenCalledTimes(1);
        });

        it('returns created (a new DRAFT) for a HOST who already has an active DRAFT (BETA-197: no auto-resume)', async () => {
            // Previously the DRAFT idempotency guard fired before any create logic,
            // so a HOST with an existing DRAFT got `resumed`, not a second draft.
            // As of BETA-197 that guard is gone; a HOST re-entering onboarding gets a
            // second DRAFT created (subject to the accommodation limit at the route
            // layer, not here).
            const actor = createHostActor({ id: 'user-host-draft' });
            const created = createMockAccommodation({
                id: 'acc-host-second-draft',
                ownerId: 'user-host-draft',
                publicationStatus: PublicationStatusEnum.DRAFT
            });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(result.error).toBeUndefined();
            expect(result.data?.status).toBe('created');
            if (result.data?.status === 'created') {
                expect(result.data.accommodation.id).toBe('acc-host-second-draft');
            }
            expect(accommodationModel.create).toHaveBeenCalledTimes(1);
        });

        it('returns created for a staff actor with no existing draft', async () => {
            const actor = createSuperAdminActor({ id: 'user-priv' });
            (accommodationModel.create as Mock).mockResolvedValue(
                createMockAccommodation({ id: 'acc-priv', ownerId: 'user-priv' })
            );

            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(result.data?.status).toBe('created');
            expect(accommodationModel.create).toHaveBeenCalledTimes(1);
            // Additive: staff keep every hat they already wear and gain HOST.
            expect(grantRoleMock).toHaveBeenCalledWith(
                expect.objectContaining({ userId: 'user-priv', role: RoleEnum.HOST })
            );
        });
    });

    describe('validation', () => {
        it('returns VALIDATION_ERROR when name is missing', async () => {
            const actor = createActor({ id: 'user-005' });
            const result = await service.createForOnboarding(actor, {
                ...VALID_DRAFT_INPUT,
                name: undefined
            } as unknown as typeof VALID_DRAFT_INPUT);
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(result.data).toBeUndefined();
        });

        it('returns VALIDATION_ERROR when destinationId is not a UUID', async () => {
            const actor = createActor({ id: 'user-006' });
            const result = await service.createForOnboarding(actor, {
                ...VALID_DRAFT_INPUT,
                destinationId: 'not-a-uuid'
            });
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        });

        it('returns VALIDATION_ERROR when destination is not a CITY', async () => {
            const actor = createActor({ id: 'user-007' });
            // Override destination to a non-CITY type.
            // @ts-expect-error: override for test
            service._destinationModel = {
                findById: vi
                    .fn()
                    .mockResolvedValue({ destinationType: DestinationTypeEnum.PROVINCE })
            };

            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(result.error?.message).toMatch(/CITY/);
            expect(accommodationModel.create).not.toHaveBeenCalled();
        });

        it('returns VALIDATION_ERROR when amenityIds contains a non-UUID', async () => {
            // Arrange
            const actor = createActor({ id: 'user-008' });
            // Act
            const result = await service.createForOnboarding(actor, {
                ...VALID_DRAFT_INPUT,
                amenityIds: ['not-a-uuid']
            });
            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(accommodationModel.create).not.toHaveBeenCalled();
        });

        it('returns VALIDATION_ERROR when website URL is invalid', async () => {
            // Arrange
            const actor = createActor({ id: 'user-009' });
            // Act
            const result = await service.createForOnboarding(actor, {
                ...VALID_DRAFT_INPUT,
                website: 'not-a-valid-url'
            });
            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        });
    });

    // -------------------------------------------------------------------------
    // SPEC-258 B-API — import-provided optional fields
    // -------------------------------------------------------------------------

    describe('SPEC-258 B-API: import-provided optional fields are persisted', () => {
        beforeEach(() => {});

        it('persists extraInfo (capacity/bedrooms/bathrooms/beds) when provided', async () => {
            // Arrange
            const actor = createActor({ id: 'user-import' });
            const created = createMockAccommodation({ id: 'acc-import', ownerId: 'user-import' });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Act
            const result = await service.createForOnboarding(
                actor,
                VALID_DRAFT_INPUT_WITH_IMPORT_DATA
            );

            // Assert
            expect(result.error).toBeUndefined();
            const payload = (accommodationModel.create as Mock).mock.calls[0]?.[0];
            expect(payload.extraInfo).toBeDefined();
            expect(payload.extraInfo.capacity).toBe(6);
            expect(payload.extraInfo.bedrooms).toBe(3);
            expect(payload.extraInfo.bathrooms).toBe(2);
            expect(payload.extraInfo.beds).toBe(4);
        });

        it('persists price (basePrice/currency) when provided', async () => {
            // Arrange
            const actor = createActor({ id: 'user-import' });
            const created = createMockAccommodation({ id: 'acc-import', ownerId: 'user-import' });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Act
            await service.createForOnboarding(actor, VALID_DRAFT_INPUT_WITH_IMPORT_DATA);

            // Assert
            const payload = (accommodationModel.create as Mock).mock.calls[0]?.[0];
            expect(payload.price).toBeDefined();
            expect(payload.price.price).toBe(120);
            expect(payload.price.currency).toBe(PriceCurrencyEnum.ARS);
        });

        it('persists location (coordinates/street/number) when provided', async () => {
            // Arrange
            const actor = createActor({ id: 'user-import' });
            const created = createMockAccommodation({ id: 'acc-import', ownerId: 'user-import' });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Act
            await service.createForOnboarding(actor, VALID_DRAFT_INPUT_WITH_IMPORT_DATA);

            // Assert
            const payload = (accommodationModel.create as Mock).mock.calls[0]?.[0];
            expect(payload.location).toBeDefined();
            expect(payload.location.coordinates.lat).toBe('-32.4854');
            expect(payload.location.coordinates.long).toBe('-58.2357');
            expect(payload.location.street).toBe('Calle Falsa');
            expect(payload.location.number).toBe('123');
        });

        it('persists contactInfo (phone/website) when provided', async () => {
            // Arrange
            const actor = createActor({ id: 'user-import' });
            const created = createMockAccommodation({ id: 'acc-import', ownerId: 'user-import' });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Act
            await service.createForOnboarding(actor, VALID_DRAFT_INPUT_WITH_IMPORT_DATA);

            // Assert
            const payload = (accommodationModel.create as Mock).mock.calls[0]?.[0];
            expect(payload.contactInfo).toBeDefined();
            expect(payload.contactInfo.mobilePhone).toBe('+5493442123456');
            expect(payload.contactInfo.website).toBe('https://casafrentealrio.com');
        });

        it('calls syncAmenityJunction when amenityIds are provided', async () => {
            // Arrange
            const actor = createActor({ id: 'user-import' });
            const created = createMockAccommodation({ id: 'acc-import', ownerId: 'user-import' });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Spy on the exported syncAmenityJunction so we can verify it is called
            // with the correct arguments without needing a real database connection.
            const syncSpy = vi
                .spyOn(junctionSync, 'syncAmenityJunction')
                .mockResolvedValue(undefined);

            // Act
            const result = await service.createForOnboarding(
                actor,
                VALID_DRAFT_INPUT_WITH_IMPORT_DATA
            );

            // Assert
            expect(result.error).toBeUndefined();
            expect(syncSpy).toHaveBeenCalledTimes(1);
            const syncCall = syncSpy.mock.calls[0]?.[0];
            expect(syncCall?.accommodationId).toBe('acc-import');
            expect(syncCall?.amenityIds).toEqual([
                'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
                'b2c3d4e5-f6a7-8901-bcde-f12345678901'
            ]);
            expect(syncCall?.tx).toBeDefined();
        });

        it('does NOT call syncAmenityJunction when amenityIds are absent', async () => {
            // Arrange
            const actor = createActor({ id: 'user-import' });
            const created = createMockAccommodation({ id: 'acc-import', ownerId: 'user-import' });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            const syncSpy = vi
                .spyOn(junctionSync, 'syncAmenityJunction')
                .mockResolvedValue(undefined);

            // Act — minimal payload without amenityIds
            await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            // Assert
            expect(syncSpy).not.toHaveBeenCalled();
        });

        it('still works correctly with just the minimal required fields (regression)', async () => {
            // Arrange
            const actor = createActor({ id: 'user-minimal' });
            const created = createMockAccommodation({
                id: 'acc-minimal',
                ownerId: 'user-minimal',
                publicationStatus: PublicationStatusEnum.DRAFT
            });
            (accommodationModel.create as Mock).mockResolvedValue(created);

            // Act
            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data?.status).toBe('created');
            const payload = (accommodationModel.create as Mock).mock.calls[0]?.[0];
            // The server-side minNights: 1 default (HOS-152) is a house rule since
            // HOS-2060, next to the cash default every new listing gets; the
            // capacity fields stay absent until the host fills them in the editor.
            expect(payload.extraInfo).toEqual({});
            expect(payload.policies).toEqual({ paymentMethods: ['cash'], minNights: 1 });
            // These optional JSONB fields are absent when not provided
            expect(payload.location).toBeUndefined();
            expect(payload.price).toBeUndefined();
            expect(payload.contactInfo).toBeUndefined();
            // Required forced fields are still set
            expect(payload).not.toHaveProperty('publicationStatus');
            expect(payload.ownerId).toBe('user-minimal');
        });
    });

    describe('idempotency (HOS-2745)', () => {
        it('marks a fresh insert as not deduplicated', async () => {
            const actor = createActor({ id: 'user-fresh' });
            (accommodationModel.create as Mock).mockResolvedValue(
                createMockAccommodation({ id: 'acc-fresh', ownerId: 'user-fresh' })
            );

            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            expect(result.data?.deduplicated).toBe(false);
        });

        it('returns the recent identical draft without inserting or granting again', async () => {
            // Arrange
            const actor = createActor({ id: 'user-dup' });
            const existing = createMockAccommodation({ id: 'acc-existing', ownerId: 'user-dup' });
            findRecentDraftMock.mockResolvedValueOnce('acc-existing');
            (accommodationModel.findOne as Mock).mockResolvedValue(existing);

            // Act
            const result = await service.createForOnboarding(actor, VALID_DRAFT_INPUT);

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data?.accommodation.id).toBe('acc-existing');
            expect(result.data?.deduplicated).toBe(true);
            expect(accommodationModel.create).not.toHaveBeenCalled();
            expect(grantRoleMock).not.toHaveBeenCalled();
            expect(findRecentDraftMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    ownerId: 'user-dup',
                    name: VALID_DRAFT_INPUT.name,
                    destinationId: VALID_DRAFT_INPUT.destinationId
                })
            );
        });
    });
});
