/**
 * venue.service.test.ts
 *
 * Unit tests for VenueService (SPEC-239 T-035 / T-036).
 *
 * Coverage:
 * - updateOwn: schema validation, ownership gate, per-section permission gates,
 *   staff bypass, delegation to base update.
 * - _executeSearch: scalar filters forwarded to model.findAll.
 * - _executeCount: scalar filters forwarded to model.count.
 * - Permission hook delegation via _canCreate / _canUpdate / _canSoftDelete.
 * - Public projection: _projectPublicEntity strips adminInfo + ownerId.
 *
 * DB interactions are fully mocked — no real DB is touched.
 */

import type { Venue } from '@repo/schemas';
import {
    PermissionEnum,
    PriceRangeEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VenueTypeEnum
} from '@repo/schemas';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// HOS-1499: every listing write now runs in a transaction and records the
// owner act; neither has a database here.
vi.mock('../../../src/utils/transaction', async () => {
    const doubles = await import('../../helpers/owner-act-doubles');
    return { withServiceTransaction: vi.fn(doubles.fakeWithServiceTransaction) };
});
vi.mock('@repo/db', async (importOriginal) => {
    const doubles = await import('../../helpers/owner-act-doubles');
    return {
        ...(await importOriginal<object>()),
        domainEventModel: doubles.domainEventModelDouble
    };
});

import { VenueService } from '../../../src/services/venue/venue.service';
import type { Actor } from '../../../src/types';
import * as permissionUtils from '../../../src/utils/permission';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ENTITY_ID = '00000000-0000-4000-a000-000000000001';
const OWNER_ID = '00000000-0000-4000-a000-000000000002';
const DEST_ID = '00000000-0000-4000-a000-000000000003';
const OTHER_USER = '00000000-0000-4000-a000-000000000099';

function makeVenueEntity(overrides: Partial<Record<string, unknown>> = {}): Venue {
    return {
        id: ENTITY_ID,
        name: 'La Parrilla del Sur',
        slug: 'la-parrilla-del-sur',
        type: VenueTypeEnum.PARRILLA,
        businessLines: ['food'],
        destinationId: DEST_ID,
        ownerId: OWNER_ID,
        publicationStatus: PublicationStatusEnum.PUBLISHED,
        averageRating: 0,
        reviewsCount: 0,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        ...overrides
    } as unknown as Venue;
}

const ownerActor: Actor = {
    id: OWNER_ID,
    roles: [RoleEnum.VENUE_OWNER],
    // SPEC-253 D2=b: single VENUE_EDIT_OWN replaces 10 per-section perms
    permissions: [PermissionEnum.VENUE_EDIT_OWN]
};

const staffActor: Actor = {
    id: 'staff-uuid-1',
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.VENUE_CREATE,
        PermissionEnum.VENUE_EDIT_ALL,
        PermissionEnum.VENUE_DELETE,
        PermissionEnum.VENUE_VIEW_ALL
    ]
};

const otherUserActor: Actor = {
    id: OTHER_USER,
    roles: [RoleEnum.VENUE_OWNER],
    // SPEC-253 D2=b: VENUE_EDIT_OWN gives owner rights but entity.ownerId != OTHER_USER
    permissions: [PermissionEnum.VENUE_EDIT_OWN]
};

// ---------------------------------------------------------------------------
// Mock model factory
// ---------------------------------------------------------------------------

function makeVenueModel(entity: Venue | null = null) {
    return {
        entityName: 'venue',
        findById: vi.fn().mockResolvedValue(entity),
        findByIds: vi.fn().mockResolvedValue(entity ? [entity] : []),
        findOne: vi.fn().mockResolvedValue(entity),
        findAll: vi
            .fn()
            .mockResolvedValue({ items: entity ? [entity] : [], total: entity ? 1 : 0 }),
        findAllWithRelations: vi.fn().mockResolvedValue({ items: [], total: 0 }),
        create: vi.fn().mockImplementation(async (data: Partial<Venue>) => ({
            id: ENTITY_ID,
            ...data
        })),
        update: vi.fn().mockImplementation(async (_where: unknown, data: Partial<Venue>) => ({
            id: ENTITY_ID,
            ...data
        })),
        updateById: vi.fn().mockImplementation(async (_id: string, data: Partial<Venue>) => ({
            id: ENTITY_ID,
            ...data
        })),
        softDelete: vi.fn().mockResolvedValue(undefined),
        hardDelete: vi.fn().mockResolvedValue(undefined),
        restore: vi.fn().mockResolvedValue(undefined),
        findWithRelations: vi.fn().mockResolvedValue(entity),
        findOneWithRelations: vi.fn().mockResolvedValue(entity),
        count: vi.fn().mockResolvedValue(0),
        getTable: vi.fn(),
        raw: vi.fn()
    };
}

function makeJunctionModel() {
    // `total` is part of the reader contract (HOS-321).
    return {
        findAll: vi.fn().mockResolvedValue({ items: [], total: 0 }),
        hardDelete: vi.fn().mockResolvedValue(1),
        create: vi.fn().mockResolvedValue({})
    };
}

/**
 * HOS-321: `ListingCatalogModel` validates the whole set through `findByIds`
 * in one query. These stubs are injected onto an `any`-typed field, so nothing
 * would flag a stale `findById`-only shape until it blew up at runtime.
 */
function makeCatalogModel(validIds: string[] = []) {
    return {
        findByIds: vi
            .fn()
            .mockImplementation((ids: readonly string[]) =>
                Promise.resolve(ids.filter((id) => validIds.includes(id)).map((id) => ({ id })))
            )
    };
}

// ---------------------------------------------------------------------------
// Service factory
// ---------------------------------------------------------------------------

type AnyService = any;

function makeService(entity: Venue | null = null): VenueService {
    const service: AnyService = new VenueService({});
    const model = makeVenueModel(entity);
    service.model = model;
    service._amenityJunctionModelInstance = makeJunctionModel();
    service._featureJunctionModelInstance = makeJunctionModel();
    service._amenityModelInstance = makeCatalogModel();
    service._featureModelInstance = makeCatalogModel();
    // HOS-166 D-1: destinationId is now owner-editable, so `_beforeUpdate`'s
    // CITY-type validation (`_assertDestinationIsCity`) can run in these unit
    // tests too — stub `_destinationModel` (real `DestinationModel` by
    // default, per the base class's constructor) so it never touches a real DB.
    service._destinationModel = {
        findById: vi.fn().mockResolvedValue({ destinationType: 'CITY' })
    };
    return service as VenueService;
}

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(permissionUtils, 'hasPermission').mockImplementation((actor, permission) =>
        (actor as Actor).permissions.includes(permission)
    );
});

// ---------------------------------------------------------------------------
// updateOwn
// ---------------------------------------------------------------------------

describe('VenueService.updateOwn', () => {
    it('normalizes a contact update through the owner update pipeline', async () => {
        const service = makeService(makeVenueEntity());
        const result = await service.updateOwn(
            ENTITY_ID,
            {
                contactInfo: {
                    mobilePhone: '3442 45-2345',
                    whatsapp: '03442 15 45-2345',
                    homePhone: '3442 45-2345',
                    workPhone: '+65 6123 4567'
                }
            },
            ownerActor
        );

        expect(result.error).toBeUndefined();
        expect(result.data?.contactInfo).toMatchObject({
            mobilePhone: '+5493442452345',
            whatsapp: '+5493442452345',
            homePhone: '+543442452345',
            workPhone: '+6561234567'
        });
    });

    it('HOS-2709: a WhatsApp number written with no stored choice defaults to LOGGED_IN_ONLY', async () => {
        const service = makeService(makeVenueEntity({ whatsappVisibility: null }));
        const result = await service.updateOwn(
            ENTITY_ID,
            { contactInfo: { whatsapp: '3442 45-2345' } },
            ownerActor
        );

        expect(result.error).toBeUndefined();
        expect(result.data?.whatsappVisibility).toBe('LOGGED_IN_ONLY');
    });

    it('HOS-2557: never overrides a stored choice when a number is written', async () => {
        const service = makeService(makeVenueEntity({ whatsappVisibility: 'LOGGED_IN_ONLY' }));
        const result = await service.updateOwn(
            ENTITY_ID,
            { contactInfo: { whatsapp: '3442 45-2345' } },
            ownerActor
        );

        expect(result.error).toBeUndefined();
        // The patch sent to the model must not carry a visibility at all.
        const model = (service as unknown as { model: { update: ReturnType<typeof vi.fn> } }).model;
        expect(model.update).toHaveBeenCalled();
        for (const [, patch] of model.update.mock.calls) {
            expect(patch).not.toHaveProperty('whatsappVisibility');
        }
    });

    it('HOS-2557: a contact update with no number sets no WhatsApp choice', async () => {
        const service = makeService(makeVenueEntity({ whatsappVisibility: null }));
        const result = await service.updateOwn(
            ENTITY_ID,
            { contactInfo: { mobilePhone: '3442 45-2345' } },
            ownerActor
        );

        expect(result.data?.whatsappVisibility ?? null).toBeNull();
    });

    it('should return NOT_FOUND when venue does not exist', async () => {
        const service = makeService(null);
        const result = await service.updateOwn(ENTITY_ID, {}, ownerActor);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('should return NOT_FOUND for non-owner actor (existence leak prevention)', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const result = await service.updateOwn(ENTITY_ID, {}, otherUserActor);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('should allow staff with VENUE_EDIT_ALL to update any listing', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const result = await service.updateOwn(
            ENTITY_ID,
            { priceRange: PriceRangeEnum.MID },
            staffActor
        );
        expect(result.error).toBeUndefined();
    });

    it('should allow an owner with VENUE_EDIT_OWN to update operational fields (US-5)', async () => {
        // SPEC-253 D2=b: single VENUE_EDIT_OWN gate replaces per-section gating.
        // The owner holds VENUE_EDIT_OWN and owns the listing. updateOwn enforces
        // the single gate, then the base update()'s _canUpdate (checkCanEditOwnOrAll)
        // accepts the owner — no VENUE_EDIT_ALL is required. Core US-5 behavior.
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const result = await service.updateOwn(
            ENTITY_ID,
            { priceRange: PriceRangeEnum.MID },
            ownerActor
        );
        expect(result.error).toBeUndefined();
    });

    it('should return FORBIDDEN when owner lacks VENUE_EDIT_OWN (single gate)', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        // Actor is the owner but has NO permissions (not VENUE_EDIT_OWN, not VENUE_EDIT_ALL)
        const actorNoPerm: Actor = {
            id: OWNER_ID,
            roles: [RoleEnum.VENUE_OWNER],
            permissions: []
        };
        const result = await service.updateOwn(
            ENTITY_ID,
            { priceRange: PriceRangeEnum.MID }, // valid schema; single perm check fires before base update
            actorNoPerm
        );
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    // SPEC-253 T-010 Block B: new owner-editable fields persist correctly
    it('should persist type when owner updates it (SPEC-253 AC-1/AC-5)', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        const result = await service.updateOwn(ENTITY_ID, { type: VenueTypeEnum.CAFE }, ownerActor);

        expect(result.error).toBeUndefined();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        // type is now owner-editable (SPEC-253 AC-5 — removed from identity-strip set)
        expect(updatePayload.type).toBe(VenueTypeEnum.CAFE);
    });

    it('should persist summary when owner updates it (SPEC-253 AC-1)', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        const result = await service.updateOwn(
            ENTITY_ID,
            { summary: 'Un resumen actualizado con más de diez caracteres.' },
            ownerActor
        );

        expect(result.error).toBeUndefined();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.summary).toBe('Un resumen actualizado con más de diez caracteres.');
    });

    it('strips nameI18n/summaryI18n/descriptionI18n/richDescriptionI18n from an owner update (HOS-2658 AC-22)', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;
        const i18nValue = { es: 'Texto ES', en: 'Text EN', pt: 'Texto PT' };

        const result = await service.updateOwn(
            ENTITY_ID,
            // Translations moved to their own endpoints (HOS-2658): a body that
            // still sends them reaches the service and the schema strips them.
            {
                summary: 'Un resumen con mas de diez caracteres.',
                nameI18n: i18nValue,
                summaryI18n: i18nValue,
                descriptionI18n: i18nValue,
                richDescriptionI18n: i18nValue
            } as Parameters<typeof service.updateOwn>[1],
            ownerActor
        );

        expect(result.error).toBeUndefined();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.summary).toBe('Un resumen con mas de diez caracteres.');
        expect(
            ['nameI18n', 'summaryI18n', 'descriptionI18n', 'richDescriptionI18n'].filter(
                (key) => key in updatePayload
            )
        ).toEqual([]);
    });

    it('should return VALIDATION_ERROR for invalid payload (extra unknown key does not cause error — stripped by schema)', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        // menuUrl must be an HTTPS URL when provided
        const result = await service.updateOwn(
            ENTITY_ID,
            { menuUrl: 'not-a-valid-url' },
            ownerActor
        );
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
    });

    it('should call model.update when staff actor performs updateOwn', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        await service.updateOwn(ENTITY_ID, { priceRange: PriceRangeEnum.MID }, staffActor);

        expect(mockUpdate).toHaveBeenCalled();
    });
});

describe('VenueService business-line validation hooks', () => {
    it('rejects invalid create lines with field and reason details', async () => {
        const service = makeService();
        await expect(
            (service as AnyService)._beforeCreate(
                { type: VenueTypeEnum.HELADERIA, businessLines: ['nightlife'] },
                ownerActor,
                { hookState: {} }
            )
        ).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            details: { field: 'businessLines', reason: 'NOT_ALLOWED_FOR_TYPE' }
        });
    });

    it('validates a changed type against stored lines, but leaves an untouched legacy row alone', async () => {
        const legacy = makeVenueEntity({
            type: VenueTypeEnum.BAR,
            businessLines: ['food', 'nightlife']
        });
        const service = makeService(legacy);
        await expect(
            (service as AnyService)._beforeUpdate({ type: VenueTypeEnum.BOLICHE }, ownerActor, {
                hookState: { updateId: ENTITY_ID }
            })
        ).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            details: { field: 'businessLines', reason: 'NOT_ALLOWED_FOR_TYPE' }
        });

        const stale = makeService(
            makeVenueEntity({
                type: VenueTypeEnum.HELADERIA,
                businessLines: ['nightlife']
            })
        );
        await expect(
            (stale as AnyService)._beforeUpdate({ summary: 'Updated summary' }, ownerActor, {
                hookState: { updateId: ENTITY_ID }
            })
        ).resolves.toMatchObject({ summary: 'Updated summary' });
    });

    it('normalizes valid business-line order before persistence', async () => {
        const service = makeService(
            makeVenueEntity({ type: VenueTypeEnum.BAR, businessLines: ['food'] })
        );
        const result = await (service as AnyService)._beforeUpdate(
            { businessLines: ['nightlife', 'food'] },
            ownerActor,
            { hookState: { updateId: ENTITY_ID } }
        );
        expect(result.businessLines).toEqual(['food', 'nightlife']);
    });
});

// ---------------------------------------------------------------------------
// updateOwn — AC-3 identity-field regression (SPEC-249 T-022)
// ---------------------------------------------------------------------------

// SPEC-249 AC-3 regression, updated per SPEC-253 AC-5 and then HOS-166 D-1:
// `type` is NO LONGER stripped (SPEC-253) — owners can now edit the listing
// sub-category. `summary` is also owner-editable. HOS-166 D-1 REVERSES
// SPEC-239 decision #5 further: `name`, `description`, `destinationId` are
// now owner-editable identity fields too (the admin no longer creates every
// listing, so the owner has to own their own identity). `slug` stays
// admin-only post-create (HOS-166 OQ-3 — derived server-side from `name` at
// create, staff-only rename after). Only true control fields
// (publicationStatus/ownerId) remain stripped.
describe('VenueService.updateOwn — identity-field regression (SPEC-249 T-022, SPEC-253, HOS-166 D-1)', () => {
    it('persists name/description/destinationId/type/summary/i18n; strips control fields + slug', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // biome-ignore lint/suspicious/noExplicitAny: simulating a forged HTTP body
        const payload: any = {
            priceRange: PriceRangeEnum.MID, // operational — must persist
            type: VenueTypeEnum.CAFE, // owner-editable (SPEC-253 D1) — must persist
            summary: 'Un nuevo resumen válido de diez caracteres o más.', // owner-editable
            name: 'Nuevo nombre del local', // HOS-166 D-1: owner-editable identity — must persist
            description:
                'Una descripción base actualizada por el propio dueño del comercio para su ficha.', // HOS-166 D-1 — must persist
            destinationId: '00000000-0000-4000-a000-0000000000ff', // HOS-166 D-1 — must persist
            slug: 'forged-slug', // immutable post-create (OQ-3) — stripped
            publicationStatus: PublicationStatusEnum.MODERATED, // control field — stripped
            ownerId: '00000000-0000-4000-a000-0000000000fe' // control field — stripped
        };

        const result = await service.updateOwn(ENTITY_ID, payload, ownerActor);

        expect(result.error).toBeUndefined();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;

        // Operational and owner-editable identity fields persist.
        expect(updatePayload.priceRange).toBe(PriceRangeEnum.MID);
        expect(updatePayload.type).toBe(VenueTypeEnum.CAFE);
        expect(updatePayload.summary).toBeDefined();
        expect(updatePayload.name).toBe('Nuevo nombre del local');
        expect(updatePayload.description).toBe(payload.description);
        expect(updatePayload.destinationId).toBe(payload.destinationId);

        // Control fields + immutable slug are still stripped by the owner-update schema.
        for (const forbidden of ['slug', 'publicationStatus', 'ownerId']) {
            expect(updatePayload).not.toHaveProperty(forbidden);
        }
    });
});

// ---------------------------------------------------------------------------
// _executeSearch (indirect — through search() public API with mocked model)
// ---------------------------------------------------------------------------

describe('VenueService search filter forwarding', () => {
    it('should call model.findAllWithRelations with deletedAt: null filter (Bug B7a: relations loaded for destinationName)', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({}, staffActor, {});

        // After B7a fix: _executeSearch uses findAllWithRelations (arg[0]=relations, arg[1]=where)
        expect(mockFindAllWithRelations).toHaveBeenCalledWith(
            expect.objectContaining({ destination: true, owner: true }),
            expect.objectContaining({ deletedAt: null }),
            expect.any(Object),
            undefined,
            undefined
        );
    });

    it('should call model.count with deletedAt: null filter', async () => {
        const service = makeService();
        const mockCount = (service as AnyService).model.count;

        await (
            service as unknown as { _executeCount: (...args: unknown[]) => unknown }
        )._executeCount({ page: 1, pageSize: 10 }, staffActor, {});

        expect(mockCount).toHaveBeenCalledWith(
            expect.objectContaining({ deletedAt: null }),
            expect.anything()
        );
    });
});

// ---------------------------------------------------------------------------
// HOS-1054 — the "apto" filter reaches the query instead of being discarded
//
// What these assert: that `features` / `amenities` arrive at the model as
// `additionalConditions` carrying the right junction table, and that the COUNT
// query gets the SAME conditions (a total computed over a wider set than the
// page would make page 2 of "sin TACC" exist and be empty).
//
// What they cannot assert: that the SQL returns the right rows. The model is
// mocked here — no database is involved. Row-level behaviour is the clause's own
// suite (`packages/db/test/utils/venue-catalog-filters.test.ts`, which
// compiles the SQL) plus the staging smoke.
// ---------------------------------------------------------------------------

describe('VenueService — apto/catalog filters (HOS-1054)', () => {
    const GLUTEN_FREE = '11111111-1111-4111-8111-111111111111';
    const LACTOSE_FREE = '22222222-2222-4222-8222-222222222222';
    const dialect = new PgDialect();

    /** Compile one `additionalConditions` entry back to SQL text. */
    const sqlOf = (condition: unknown): string =>
        dialect.sqlToQuery(condition as Parameters<typeof dialect.sqlToQuery>[0]).sql;

    it('forwards the features filter as an additionalCondition on the feature junction', async () => {
        const service = makeService(makeVenueEntity());
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch(
            { page: 1, pageSize: 10, features: [GLUTEN_FREE, LACTOSE_FREE] },
            staffActor,
            {}
        );

        const additionalConditions = mockFindAllWithRelations.mock.calls[0][3];
        expect(additionalConditions).toHaveLength(1);
        expect(sqlOf(additionalConditions[0])).toContain('"r_venue_feature"');
    });

    it('never leaks the filter into the scalar where clause', async () => {
        // `features` is an array against a junction table; if it slipped into the
        // `where` object the base builder would try to compare a `features` COLUMN
        // that does not exist on `venues`.
        const service = makeService(makeVenueEntity());
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({ page: 1, pageSize: 10, features: [GLUTEN_FREE] }, staffActor, {});

        expect(mockFindAllWithRelations.mock.calls[0][1]).not.toHaveProperty('features');
        expect(mockFindAllWithRelations.mock.calls[0][1]).not.toHaveProperty('amenities');
    });

    it('applies the SAME conditions to the count query', async () => {
        const service = makeService();
        const mockCount = (service as AnyService).model.count;

        await (
            service as unknown as { _executeCount: (...args: unknown[]) => unknown }
        )._executeCount({ page: 1, pageSize: 10, features: [GLUTEN_FREE] }, staffActor, {});

        const options = mockCount.mock.calls[0][1] as { additionalConditions?: unknown[] };
        expect(options.additionalConditions).toHaveLength(1);
        expect(sqlOf((options.additionalConditions as unknown[])[0])).toContain(
            '"r_venue_feature"'
        );
    });

    it('forwards the amenities filter on the amenity junction', async () => {
        const service = makeService(makeVenueEntity());
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({ page: 1, pageSize: 10, amenities: [GLUTEN_FREE] }, staffActor, {});

        const additionalConditions = mockFindAllWithRelations.mock.calls[0][3];
        expect(additionalConditions).toHaveLength(1);
        expect(sqlOf(additionalConditions[0])).toContain('"r_venue_amenity"');
    });

    it('passes undefined — not an empty array — when no catalog filter is active', async () => {
        const service = makeService(makeVenueEntity());
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({}, staffActor, {});

        expect(mockFindAllWithRelations.mock.calls[0][3]).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// _projectPublicEntity
// ---------------------------------------------------------------------------

describe('VenueService._projectPublicEntity', () => {
    it('should strip adminInfo from the projected entity', () => {
        const entity = makeVenueEntity({ adminInfo: { notes: 'internal' } });
        const service = makeService(entity);
        const result = (service as AnyService)._projectPublicEntity(entity);
        expect(result).not.toHaveProperty('adminInfo');
    });

    it('should strip ownerId from the projected entity', () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const result = (service as AnyService)._projectPublicEntity(entity);
        expect(result).not.toHaveProperty('ownerId');
    });
});

// ---------------------------------------------------------------------------
// _canView (visibility gate) — HOS-117 T-022
// ---------------------------------------------------------------------------

describe('VenueService._canView', () => {
    it('should throw GONE for a deleted PUBLIC entity when actor lacks VENUE_VIEW_ALL', () => {
        // The deleted-at gate fires first (before the owner check), so both owner
        // and non-owner actors without VENUE_VIEW_ALL receive GONE (410,
        // deindex) instead of NOT_FOUND (404, never existed) — but only because
        // this listing was PUBLIC (indexable) before deletion.
        const entity = makeVenueEntity({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            deletedAt: new Date()
        });
        const service = makeService(entity);
        expect(() => (service as AnyService)._canView(ownerActor, entity)).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.GONE })
        );
        expect(() => (service as AnyService)._canView(otherUserActor, entity)).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.GONE })
        );
    });

    it('should throw NOT_FOUND (not GONE) for a deleted PRIVATE entity — anti-enumeration (SPEC-092 T-087)', () => {
        // A PRIVATE listing was never publicly discoverable, so its deletion
        // must stay a uniform 404 (never distinguishable from never-existed).
        const entity = makeVenueEntity({
            publicationStatus: PublicationStatusEnum.DRAFT,
            deletedAt: new Date()
        });
        const service = makeService(entity);
        expect(() => (service as AnyService)._canView(otherUserActor, entity)).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.NOT_FOUND })
        );
        expect(() => (service as AnyService)._canView(ownerActor, entity)).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.NOT_FOUND })
        );
    });

    it('should allow staff with VENUE_VIEW_ALL to view deleted entities', () => {
        const entity = makeVenueEntity({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            deletedAt: new Date()
        });
        const service = makeService(entity);
        expect(() => (service as AnyService)._canView(staffActor, entity)).not.toThrow();
    });
});

// ---------------------------------------------------------------------------
// ENTITY_NAME
// ---------------------------------------------------------------------------

describe('VenueService.ENTITY_NAME', () => {
    it('should be "venue"', () => {
        expect(VenueService.ENTITY_NAME).toBe('venue');
    });
});

// ---------------------------------------------------------------------------
// Public search/count visibility filter (AC-6.2 / AC-4.3 regression)
// A hidden (PRIVATE/non-ACTIVE) listing must never surface on the public list.
// ---------------------------------------------------------------------------

describe('VenueService public search visibility filter (AC-6.2)', () => {
    it('forces publicationStatus=PUBLISHED on public search (no hidden-listing leak)', async () => {
        const service = makeService(makeVenueEntity());
        const model = (service as AnyService).model;
        await service.search(otherUserActor, { page: 1, pageSize: 10 });
        // After B7a fix: _executeSearch uses findAllWithRelations (arg[0]=relations, arg[1]=where)
        expect(model.findAllWithRelations).toHaveBeenCalled();
        expect(model.findAllWithRelations.mock.calls[0][1]).toMatchObject({
            deletedAt: null,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
    });

    it('forces the same visibility filter on the public count', async () => {
        const service = makeService(makeVenueEntity());
        const model = (service as AnyService).model;
        await service.count(otherUserActor, { page: 1, pageSize: 10 });
        expect(model.count).toHaveBeenCalled();
        expect(model.count.mock.calls[0][0]).toMatchObject({
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
    });
});

// ---------------------------------------------------------------------------
// assignOwner — dedicated ownership action (regression: SPEC-239 assign-owner
// was routed through update(), which omits ownerId, so it silently no-op'd)
// ---------------------------------------------------------------------------

describe('VenueService.assignOwner', () => {
    it('writes the new ownerId via model.update for a staff actor', async () => {
        const service = makeService(makeVenueEntity());
        const model = (service as AnyService).model;

        const result = await service.assignOwner(staffActor, ENTITY_ID, OTHER_USER);

        expect(result.error).toBeUndefined();
        expect(model.update).toHaveBeenCalledTimes(1);
        // The update payload MUST carry ownerId (the bug was that it never did).
        expect(model.update.mock.calls[0][1]).toMatchObject({ ownerId: OTHER_USER });
        expect(result.data?.ownerId).toBe(OTHER_USER);
    });

    it('returns FORBIDDEN when the actor lacks VENUE_EDIT_ALL', async () => {
        const service = makeService(makeVenueEntity());
        const model = (service as AnyService).model;

        const result = await service.assignOwner(ownerActor, ENTITY_ID, OTHER_USER);

        expect(result.data).toBeUndefined();
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(model.update).not.toHaveBeenCalled();
    });

    it('returns NOT_FOUND when the listing does not exist', async () => {
        const service = makeService(null);
        const model = (service as AnyService).model;

        const result = await service.assignOwner(staffActor, ENTITY_ID, OTHER_USER);

        expect(result.data).toBeUndefined();
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(model.update).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// listOwn — owner-tier read inherited from BaseListingService (SPEC-249 T-004)
// ---------------------------------------------------------------------------

describe('VenueService.listOwn', () => {
    it("lists the owner's own non-deleted venue listings (hard-scoped to ownerId)", async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockFindAll = (service as AnyService).model.findAll;

        const result = await service.listOwn(ownerActor);

        expect(result.error).toBeUndefined();
        expect(result.data?.listings).toHaveLength(1);
        expect(mockFindAll).toHaveBeenCalledWith(
            { ownerId: OWNER_ID, deletedAt: null },
            { page: 1, pageSize: 100 },
            undefined,
            undefined
        );
    });
});

// ---------------------------------------------------------------------------
// Bug B7a regression — _executeSearch loads destination+owner relations
// Fixes: destinationName always empty on venue card (findAll never joined
// the destination table; findAllWithRelations does).
// ---------------------------------------------------------------------------

describe('VenueService._executeSearch — B7a regression (destination relation loaded)', () => {
    it('passes destination: true and owner: true to findAllWithRelations', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({}, staffActor, {});

        expect(mockFindAllWithRelations).toHaveBeenCalledWith(
            expect.objectContaining({ destination: true, owner: true }),
            expect.any(Object),
            expect.any(Object),
            undefined,
            undefined
        );
    });

    it('preserves the AC-6.2 security invariant (publicationStatus=PUBLISHED + deletedAt=null) in the where argument', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({ page: 1, pageSize: 10, destinationId: DEST_ID }, staffActor, {});

        // arg[1] is the where object in findAllWithRelations
        expect(mockFindAllWithRelations.mock.calls[0]?.[1]).toMatchObject({
            deletedAt: null,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
        // Scalar filters from caller are forwarded too
        expect(mockFindAllWithRelations.mock.calls[0]?.[1]).toMatchObject({
            destinationId: DEST_ID
        });
    });
});

// ---------------------------------------------------------------------------
// BETA-119 regression — _executeSearch forwards sort from ctx.pagination
// Before the fix, sortBy/sortOrder were destructured out of params (to _sortBy/
// _sortOrder) and discarded, so findAllWithRelations received only { page,
// pageSize } and built no ORDER BY — the public listing's sort dropdown was a
// silent no-op. BaseCrudRead.search republishes sort via ctx.pagination, so the
// service must read it from there.
// ---------------------------------------------------------------------------

describe('VenueService._executeSearch — BETA-119 regression (sort forwarded from ctx.pagination)', () => {
    it('forwards ctx.pagination.sortBy/sortOrder into the findAllWithRelations pagination argument', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({}, staffActor, {
            pagination: { page: 1, pageSize: 10, sortBy: 'name', sortOrder: 'asc' }
        });

        // arg[2] is the pagination options object in findAllWithRelations
        expect(mockFindAllWithRelations.mock.calls[0]?.[2]).toMatchObject({
            page: 1,
            pageSize: 10,
            sortBy: 'name',
            sortOrder: 'asc'
        });
    });

    it('leaves sortBy/sortOrder undefined when ctx has no pagination (no ORDER BY forced)', async () => {
        const entity = makeVenueEntity();
        const service = makeService(entity);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({}, staffActor, {});

        const paginationArg = mockFindAllWithRelations.mock.calls[0]?.[2] as {
            sortBy?: unknown;
            sortOrder?: unknown;
        };
        expect(paginationArg.sortBy).toBeUndefined();
        expect(paginationArg.sortOrder).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// verifyListing: the admin verification badge (HOS-3048, mirrors
// AccommodationService.verifyAccommodation)
// ---------------------------------------------------------------------------

describe('VenueService.verifyListing', () => {
    const verifierActor: Actor = {
        id: 'verifier-uuid-1',
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.VENUE_VERIFY]
    };

    it('verifies: stamps isVerified, verifiedAt and the actor id', async () => {
        // Arrange
        const service = makeService(makeVenueEntity());
        const model = (service as AnyService).model;

        // Act
        const result = await service.verifyListing(verifierActor, ENTITY_ID, true);

        // Assert
        expect(result.error).toBeUndefined();
        expect(model.update).toHaveBeenCalledTimes(1);
        const patch = model.update.mock.calls[0][1];
        expect(patch.isVerified).toBe(true);
        expect(patch.verifiedAt).toBeInstanceOf(Date);
        expect(patch.verifiedById).toBe(verifierActor.id);
    });

    it('unverifies: clears isVerified, verifiedAt and verifiedById', async () => {
        // Arrange
        const service = makeService(makeVenueEntity({ isVerified: true }));
        const model = (service as AnyService).model;

        // Act
        const result = await service.verifyListing(verifierActor, ENTITY_ID, false);

        // Assert
        expect(result.error).toBeUndefined();
        expect(model.update.mock.calls[0][1]).toMatchObject({
            isVerified: false,
            verifiedAt: null,
            verifiedById: null
        });
    });

    it('refuses an owner and the other vertical verify permission with FORBIDDEN', async () => {
        // Arrange
        const service = makeService(makeVenueEntity());
        const model = (service as AnyService).model;
        const otherVerticalActor: Actor = {
            id: 'verifier-uuid-2',
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.EXPERIENCE_VERIFY]
        };

        // Act
        const asOwner = await service.verifyListing(ownerActor, ENTITY_ID, true);
        const asOtherVertical = await service.verifyListing(otherVerticalActor, ENTITY_ID, true);

        // Assert
        expect(asOwner.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(asOtherVertical.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(model.update).not.toHaveBeenCalled();
    });

    it('returns NOT_FOUND when the listing does not exist', async () => {
        // Arrange
        const service = makeService(null);
        const model = (service as AnyService).model;

        // Act
        const result = await service.verifyListing(verifierActor, ENTITY_ID, true);

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(model.update).not.toHaveBeenCalled();
    });
});
