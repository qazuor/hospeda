/**
 * experience.service.test.ts
 *
 * Unit tests for ExperienceService (SPEC-240 T-017).
 *
 * Coverage:
 * - updateOwn: schema validation, ownership gate, per-section permission gates,
 *   staff bypass, delegation to base update.
 * - _executeSearch: scalar filters forwarded to model.findAllWithRelations.
 * - _executeCount: scalar filters forwarded to model.count.
 * - Permission hook delegation via _canCreate / _canUpdate / _canSoftDelete.
 * - Public projection: _projectPublicEntity strips adminInfo + ownerId.
 * - Owner-scoping guard (SPEC-169 discipline + SPEC-240 AC-4.1):
 *   owner can update operational sections only on their own listing.
 *   Non-owner gets NOT_FOUND (existence leak prevention).
 *   Admin identity fields (name, slug, type, priceFrom, priceUnit, destinationId)
 *   are absent from the owner schema and silently stripped.
 *
 * DB interactions are fully mocked — no real DB is touched.
 */

import { experiences } from '@repo/db';
import type { Experience } from '@repo/schemas';
import {
    ExperiencePriceUnitEnum,
    ExperienceTypeEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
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

import { ExperienceService } from '../../../src/services/experience/experience.service';
import type { Actor } from '../../../src/types';
import * as permissionUtils from '../../../src/utils/permission';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ENTITY_ID = '00000000-0000-4000-a000-000000000001';
const OWNER_ID = '00000000-0000-4000-a000-000000000002';
const DEST_ID = '00000000-0000-4000-a000-000000000003';
const OTHER_USER = '00000000-0000-4000-a000-000000000099';

function makeExperienceEntity(overrides: Partial<Experience> = {}): Experience {
    return {
        id: ENTITY_ID,
        name: 'City Kayak Tour',
        slug: 'city-kayak-tour',
        type: ExperienceTypeEnum.EXCURSION,
        businessLines: ['standard'],
        priceFrom: 150000,
        priceUnit: ExperiencePriceUnitEnum.PER_PERSON,
        isPriceOnRequest: false,
        destinationId: DEST_ID,
        ownerId: OWNER_ID,
        publicationStatus: PublicationStatusEnum.PUBLISHED,
        inactiveSince: new Date('2024-01-01'),
        deadlinesVersion: 1,
        averageRating: 0,
        reviewsCount: 0,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        ...overrides
    } as Experience;
}

const ownerActor: Actor = {
    id: OWNER_ID,
    roles: [RoleEnum.EXPERIENCE_OWNER],
    // SPEC-253 D2=b: single EXPERIENCE_EDIT_OWN replaces 10 per-section perms
    permissions: [PermissionEnum.EXPERIENCE_EDIT_OWN]
};

const staffActor: Actor = {
    id: 'staff-uuid-1',
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.EXPERIENCE_CREATE,
        PermissionEnum.EXPERIENCE_EDIT_ALL,
        PermissionEnum.EXPERIENCE_DELETE,
        PermissionEnum.EXPERIENCE_VIEW_ALL
    ]
};

const otherUserActor: Actor = {
    id: OTHER_USER,
    roles: [RoleEnum.EXPERIENCE_OWNER],
    // SPEC-253 D2=b: EXPERIENCE_EDIT_OWN gives owner rights but entity.ownerId != OTHER_USER
    permissions: [PermissionEnum.EXPERIENCE_EDIT_OWN]
};

// ---------------------------------------------------------------------------
// Mock model factory
// ---------------------------------------------------------------------------

// biome-ignore lint/suspicious/noExplicitAny: test helper — explicit any is intentional for mock wiring
type AnyService = any;

function makeExperienceModel(entity: Experience | null = null) {
    return {
        entityName: 'experiences',
        findById: vi.fn().mockResolvedValue(entity),
        findByIds: vi.fn().mockResolvedValue(entity ? [entity] : []),
        findOne: vi.fn().mockResolvedValue(entity),
        findAll: vi
            .fn()
            .mockResolvedValue({ items: entity ? [entity] : [], total: entity ? 1 : 0 }),
        findAllWithRelations: vi.fn().mockResolvedValue({ items: [], total: 0 }),
        create: vi.fn().mockImplementation(async (data: Partial<Experience>) => ({
            id: ENTITY_ID,
            ...data
        })),
        update: vi.fn().mockImplementation(async (_where: unknown, data: Partial<Experience>) => ({
            id: ENTITY_ID,
            ...data
        })),
        updateById: vi.fn().mockImplementation(async (_id: string, data: Partial<Experience>) => ({
            id: ENTITY_ID,
            ...data
        })),
        softDelete: vi.fn().mockResolvedValue(undefined),
        hardDelete: vi.fn().mockResolvedValue(undefined),
        restore: vi.fn().mockResolvedValue(undefined),
        findWithRelations: vi.fn().mockResolvedValue(entity),
        findOneWithRelations: vi.fn().mockResolvedValue(entity),
        count: vi.fn().mockResolvedValue(0),
        getTable: vi.fn(() => experiences),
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

function makeService(entity: Experience | null = null): ExperienceService {
    const service: AnyService = new ExperienceService({});
    const model = makeExperienceModel(entity);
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
    return service as ExperienceService;
}

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(permissionUtils, 'hasPermission').mockImplementation((actor, permission) =>
        (actor as Actor).permissions.includes(permission)
    );
});

// ---------------------------------------------------------------------------
// updateOwn — ownership gate (SPEC-240 AC-4.1 / SPEC-169 discipline)
// ---------------------------------------------------------------------------

describe('ExperienceService.updateOwn — ownership gate', () => {
    it('normalizes a contact update through the owner update pipeline', async () => {
        const service = makeService(makeExperienceEntity());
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

    it('should return NOT_FOUND when experience does not exist', async () => {
        const service = makeService(null);
        const result = await service.updateOwn(ENTITY_ID, {}, ownerActor);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('should return NOT_FOUND for a non-owner actor (existence leak prevention)', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const result = await service.updateOwn(ENTITY_ID, {}, otherUserActor);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('should allow the listing owner with editOwn permission to update operational fields', async () => {
        // Core US-5 / AC-4.1: owner can edit operational sections on their own listing.
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const result = await service.updateOwn(ENTITY_ID, { isPriceOnRequest: true }, ownerActor);
        expect(result.error).toBeUndefined();
    });

    it('should allow staff with EXPERIENCE_EDIT_ALL to update any listing', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const result = await service.updateOwn(ENTITY_ID, { isPriceOnRequest: false }, staffActor);
        expect(result.error).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// updateOwn — per-section permission gates
// ---------------------------------------------------------------------------

describe('ExperienceService.updateOwn — single EXPERIENCE_EDIT_OWN gate (SPEC-253 D2=b)', () => {
    it('should return FORBIDDEN when owner lacks EXPERIENCE_EDIT_OWN (no per-section gates)', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const actorNoPerm: Actor = {
            id: OWNER_ID,
            roles: [RoleEnum.EXPERIENCE_OWNER],
            permissions: [] // no permissions at all
        };
        const result = await service.updateOwn(ENTITY_ID, { isPriceOnRequest: true }, actorNoPerm);
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    // SPEC-253 T-010 Block B: new owner-editable fields persist correctly
    it('should persist type when owner updates it (SPEC-253 AC-1/AC-5)', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        const result = await service.updateOwn(
            ENTITY_ID,
            { type: ExperienceTypeEnum.TOUR_GUIDE },
            ownerActor
        );

        expect(result.error).toBeUndefined();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        // type is now owner-editable (SPEC-253 AC-5 — removed from identity-strip set)
        expect(updatePayload.type).toBe(ExperienceTypeEnum.TOUR_GUIDE);
    });

    it('should persist priceFrom and priceUnit when owner updates them (SPEC-253 AC-1)', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        const result = await service.updateOwn(
            ENTITY_ID,
            { priceFrom: 250000, priceUnit: ExperiencePriceUnitEnum.PER_GROUP },
            ownerActor
        );

        expect(result.error).toBeUndefined();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.priceFrom).toBe(250000);
        expect(updatePayload.priceUnit).toBe(ExperiencePriceUnitEnum.PER_GROUP);
    });

    it('should persist summary when owner updates it (SPEC-253 AC-1)', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        const result = await service.updateOwn(
            ENTITY_ID,
            { summary: 'Resumen actualizado con diez o más caracteres.' },
            ownerActor
        );

        expect(result.error).toBeUndefined();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.summary).toBe('Resumen actualizado con diez o más caracteres.');
    });

    it('strips nameI18n/summaryI18n/descriptionI18n/richDescriptionI18n from an owner update (HOS-2658 AC-22)', async () => {
        const entity = makeExperienceEntity();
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

    it('should bypass per-section gates for staff with EXPERIENCE_EDIT_ALL', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        // Staff can update any field without any editOwn permission
        const result = await service.updateOwn(
            ENTITY_ID,
            { richDescription: '<p>New description</p>', isPriceOnRequest: true },
            staffActor
        );
        expect(result.error).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// updateOwn — schema enforcement (identity fields stripped)
// ---------------------------------------------------------------------------

describe('ExperienceService.updateOwn — schema enforcement', () => {
    // SPEC-253 AC-5: type/priceFrom/priceUnit are now owner-editable.
    // HOS-166 D-1: name/description/destinationId are ALSO now owner-editable
    // identity fields (reverses SPEC-239 decision #5). Only `slug` (immutable
    // post-create, OQ-3) and true control fields remain admin-only.
    it('accepts type/priceFrom/priceUnit AND name/destinationId (HOS-166 D-1 identity reversal)', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;
        // biome-ignore lint/suspicious/noExplicitAny: test coercion — simulating mixed HTTP body
        const mixedPayload: any = {
            isPriceOnRequest: false, // valid operational field — persists
            type: ExperienceTypeEnum.TOUR_GUIDE, // owner-editable — persists
            priceFrom: 150000, // owner-editable — persists (non-negative integer)
            name: 'Nuevo nombre', // HOS-166 D-1: owner-editable identity — persists
            destinationId: '00000000-0000-4000-a000-0000000000aa' // HOS-166 D-1 — persists
        };
        const result = await service.updateOwn(ENTITY_ID, mixedPayload, ownerActor);
        expect(result.error).toBeUndefined();
        const updateArgs = mockUpdate.mock.calls[0];
        if (updateArgs) {
            const updatePayload = updateArgs[1] as Record<string, unknown>;
            // type and priceFrom persist (SPEC-253 AC-5)
            expect(updatePayload.type).toBe(ExperienceTypeEnum.TOUR_GUIDE);
            expect(updatePayload.priceFrom).toBe(150000);
            // Identity fields now persist too (HOS-166 D-1)
            expect(updatePayload.name).toBe('Nuevo nombre');
            expect(updatePayload.destinationId).toBe(mixedPayload.destinationId);
        }
    });

    it('still strips slug (immutable post-create — HOS-166 OQ-3)', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;
        // biome-ignore lint/suspicious/noExplicitAny: test coercion — simulating a forged HTTP body
        const payload: any = { isPriceOnRequest: false, slug: 'forged-slug' };
        await service.updateOwn(ENTITY_ID, payload, ownerActor);
        const updateArgs = mockUpdate.mock.calls[0];
        if (updateArgs) {
            const updatePayload = updateArgs[1] as Record<string, unknown>;
            expect(updatePayload).not.toHaveProperty('slug');
        }
    });
});

// ---------------------------------------------------------------------------
// updateOwn — AC-3 identity-field regression (SPEC-249 T-022)
// ---------------------------------------------------------------------------

// SPEC-249 AC-3 regression, updated per SPEC-253 AC-5 and then HOS-166 D-1:
// `type`, `priceFrom`, `priceUnit` are NO LONGER stripped (SPEC-253) — owners
// can now edit them. `summary` is also owner-editable. HOS-166 D-1 further
// reverses SPEC-239 decision #5: `name`, `description`, `destinationId` are
// now owner-editable identity fields too. `slug` stays admin-only post-create
// (OQ-3); only true control fields (publicationStatus/
// ownerId) remain stripped.
describe('ExperienceService.updateOwn — identity-field regression (SPEC-249 T-022, SPEC-253, HOS-166 D-1)', () => {
    it('persists name/description/destinationId/type/priceFrom/priceUnit/summary/i18n; strips slug + control fields', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // biome-ignore lint/suspicious/noExplicitAny: simulating a mixed HTTP body
        const payload: any = {
            // false (HOS-1943): with the flag ON the service stores priceFrom = null,
            // which is covered by its own describe block below.
            isPriceOnRequest: false, // operational — must persist
            type: ExperienceTypeEnum.TOUR_GUIDE, // owner-editable (SPEC-253 D1) — must persist
            priceFrom: 100000, // owner-editable — must persist
            priceUnit: ExperiencePriceUnitEnum.PER_GROUP, // owner-editable — must persist
            name: 'Nuevo nombre del tour', // HOS-166 D-1: owner-editable identity — must persist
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

        // Operational and owner-editable fields persist.
        expect(updatePayload.isPriceOnRequest).toBe(false);
        expect(updatePayload.type).toBe(ExperienceTypeEnum.TOUR_GUIDE); // SPEC-253 AC-5
        expect(updatePayload.priceFrom).toBe(100000); // SPEC-253 AC-5
        expect(updatePayload.priceUnit).toBe(ExperiencePriceUnitEnum.PER_GROUP); // SPEC-253 AC-5
        expect(updatePayload.name).toBe('Nuevo nombre del tour'); // HOS-166 D-1
        expect(updatePayload.description).toBe(payload.description); // HOS-166 D-1
        expect(updatePayload.destinationId).toBe(payload.destinationId); // HOS-166 D-1

        // Immutable slug + control fields are still stripped by the owner-update schema.
        for (const forbidden of ['slug', 'publicationStatus', 'ownerId']) {
            expect(updatePayload).not.toHaveProperty(forbidden);
        }
    });
});

// ---------------------------------------------------------------------------
// _executeSearch
// ---------------------------------------------------------------------------

describe('ExperienceService search filter forwarding', () => {
    it('should call model.findAllWithRelations with deletedAt: null filter (Bug B3: relations loaded for destinationName)', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({}, staffActor, {});

        // After B3 fix: _executeSearch uses findAllWithRelations (arg[0]=relations, arg[1]=where)
        expect(mockFindAllWithRelations).toHaveBeenCalledWith(
            expect.objectContaining({ destination: true, owner: true }),
            expect.objectContaining({ deletedAt: null }),
            expect.any(Object),
            undefined,
            undefined
        );
    });

    it('should forward type filter to model.findAllWithRelations', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch(
            { type: ExperienceTypeEnum.TOUR_GUIDE, page: 1, pageSize: 10 },
            staffActor,
            {}
        );

        // After B3 fix: _executeSearch uses findAllWithRelations (arg[0]=relations, arg[1]=where)
        expect(mockFindAllWithRelations).toHaveBeenCalledWith(
            expect.objectContaining({ destination: true, owner: true }),
            expect.objectContaining({ type: ExperienceTypeEnum.TOUR_GUIDE, deletedAt: null }),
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

describe('ExperienceService public search: q filter (HOS-2055)', () => {
    it('applies q only as an additional condition to search and count', async () => {
        const service = makeService();
        const model = (service as AnyService).model;
        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({ page: 1, pageSize: 10 }, staffActor, {});
        await (
            service as unknown as { _executeCount: (...args: unknown[]) => unknown }
        )._executeCount({ page: 1, pageSize: 10 }, staffActor, {});
        const baseSearchCall = model.findAllWithRelations.mock.calls[0] as unknown[];
        const baseCountCall = model.count.mock.calls[0] as unknown[];
        const params = { page: 1, pageSize: 10, q: 'parrilla' };

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch(params, staffActor, {});
        await (
            service as unknown as { _executeCount: (...args: unknown[]) => unknown }
        )._executeCount(params, staffActor, {});

        const searchCall = model.findAllWithRelations.mock.calls[1] as unknown[];
        const countCall = model.count.mock.calls[1] as unknown[];
        expect(Object.hasOwn(searchCall[1] as object, 'q')).toBe(false);
        expect(Object.hasOwn(countCall[0] as object, 'q')).toBe(false);
        expect((searchCall[3] as unknown[] | undefined)?.length ?? 0).toBe(
            ((baseSearchCall[3] as unknown[] | undefined)?.length ?? 0) + 1
        );
        expect(
            (countCall[1] as { additionalConditions: unknown[] }).additionalConditions
        ).toHaveLength(
            ((baseCountCall[1] as { additionalConditions?: unknown[] }).additionalConditions
                ?.length ?? 0) + 1
        );
    });

    it('does not add a condition for whitespace-only q', async () => {
        const service = makeService();
        const model = (service as AnyService).model;
        const params = { page: 1, pageSize: 10, q: '   ' };

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch(params, staffActor, {});
        await (
            service as unknown as { _executeCount: (...args: unknown[]) => unknown }
        )._executeCount(params, staffActor, {});

        const searchCall = model.findAllWithRelations.mock.calls[0] as unknown[];
        const countCall = model.count.mock.calls[0] as unknown[];
        expect(Object.hasOwn(searchCall[1] as object, 'q')).toBe(false);
        expect(searchCall[3]).toBeUndefined();
        expect(countCall[1]).toEqual({ tx: undefined });
    });
});

// ---------------------------------------------------------------------------
// Public search/count visibility filter (AC-6.2 / AC-4.3 regression)
// A hidden (PRIVATE / non-ACTIVE) listing must never surface on the public list.
// Before this fix the experience public list leaked DRAFT/PRIVATE/no-subscription
// listings because _executeSearch only filtered deletedAt=null (venue parity).
// ---------------------------------------------------------------------------

describe('ExperienceService public search visibility filter (AC-6.2)', () => {
    it('forces publicationStatus=PUBLISHED on public search (no hidden-listing leak)', async () => {
        const service = makeService(makeExperienceEntity());
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({ page: 1, pageSize: 10 }, otherUserActor, {});

        // After B3 fix: _executeSearch uses findAllWithRelations (arg[0]=relations, arg[1]=where)
        expect(mockFindAllWithRelations).toHaveBeenCalled();
        expect(mockFindAllWithRelations.mock.calls[0][1]).toMatchObject({
            deletedAt: null,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
    });

    it('cannot be widened by a caller-supplied publicationStatus param', async () => {
        const service = makeService(makeExperienceEntity());
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch(
            {
                publicationStatus: PublicationStatusEnum.DRAFT,
                page: 1,
                pageSize: 10
            },
            otherUserActor,
            {}
        );

        // The forced gates are applied AFTER the spread, so they win.
        // arg[1] is the where object in findAllWithRelations
        expect(mockFindAllWithRelations.mock.calls[0][1]).toMatchObject({
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
    });

    it('forces the same visibility filter on the public count', async () => {
        const service = makeService(makeExperienceEntity());
        const mockCount = (service as AnyService).model.count;

        await (
            service as unknown as { _executeCount: (...args: unknown[]) => unknown }
        )._executeCount({ page: 1, pageSize: 10 }, otherUserActor, {});

        expect(mockCount.mock.calls[0][0]).toMatchObject({
            deletedAt: null,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
    });
});

// ---------------------------------------------------------------------------
// _projectPublicEntity
// ---------------------------------------------------------------------------

describe('ExperienceService._projectPublicEntity', () => {
    it('should strip adminInfo from the projected entity', () => {
        const entity = makeExperienceEntity({ adminInfo: { favorite: false, notes: 'internal' } });
        const service = makeService(entity);
        const result = (service as AnyService)._projectPublicEntity(entity);
        expect(result).not.toHaveProperty('adminInfo');
    });

    it('should strip ownerId from the projected entity', () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const result = (service as AnyService)._projectPublicEntity(entity);
        expect(result).not.toHaveProperty('ownerId');
    });

    it('should preserve pricing fields (priceFrom, priceUnit, isPriceOnRequest) in public projection', () => {
        const entity = makeExperienceEntity({ priceFrom: 50000, isPriceOnRequest: false });
        const service = makeService(entity);
        const result = (service as AnyService)._projectPublicEntity(entity);
        expect(result).toHaveProperty('priceFrom', 50000);
        expect(result).toHaveProperty('priceUnit');
        expect(result).toHaveProperty('isPriceOnRequest', false);
    });
});

// ---------------------------------------------------------------------------
// _canView (visibility gate)
// ---------------------------------------------------------------------------

describe('ExperienceService._canView', () => {
    it('should throw GONE for a deleted PUBLIC entity when actor lacks EXPERIENCE_VIEW_ALL', () => {
        // The deleted-at gate fires first (before the owner check), so both owner
        // and non-owner actors without EXPERIENCE_VIEW_ALL receive GONE (HOS-117
        // T-022) — but only because this listing was PUBLIC (indexable) before
        // deletion. Refined product decision: 410 is reserved for content that
        // was actually publicly discoverable.
        const entity = makeExperienceEntity({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            deletedAt: new Date()
        });
        const service = makeService(entity);
        // Owner without EXPERIENCE_VIEW_ALL → GONE (matches venue parity)
        expect(() => (service as AnyService)._canView(ownerActor, entity)).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.GONE })
        );
        // Non-owner, non-staff also gets GONE
        const nonOwner: Actor = { id: OTHER_USER, roles: [RoleEnum.USER], permissions: [] };
        expect(() => (service as AnyService)._canView(nonOwner, entity)).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.GONE })
        );
    });

    it('should throw NOT_FOUND (not GONE) for a deleted PRIVATE entity — anti-enumeration (SPEC-092 T-087)', () => {
        // A PRIVATE listing was never publicly discoverable, so its deletion
        // must not be observably distinguishable from never-existed (uniform
        // 404), preserving the anti-enumeration contract.
        const entity = makeExperienceEntity({
            publicationStatus: PublicationStatusEnum.DRAFT,
            deletedAt: new Date()
        });
        const service = makeService(entity);
        const nonOwner: Actor = { id: OTHER_USER, roles: [RoleEnum.USER], permissions: [] };
        expect(() => (service as AnyService)._canView(nonOwner, entity)).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.NOT_FOUND })
        );
        expect(() => (service as AnyService)._canView(ownerActor, entity)).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.NOT_FOUND })
        );
    });

    it('should allow staff with EXPERIENCE_VIEW_ALL to view deleted entities', () => {
        const entity = makeExperienceEntity({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            deletedAt: new Date()
        });
        const service = makeService(entity);
        expect(() => (service as AnyService)._canView(staffActor, entity)).not.toThrow();
    });

    it('should throw NOT_FOUND for PRIVATE listing when actor is not owner or staff', () => {
        const entity = makeExperienceEntity({ publicationStatus: PublicationStatusEnum.DRAFT });
        const service = makeService(entity);
        const publicActor: Actor = { id: OTHER_USER, roles: [RoleEnum.USER], permissions: [] };
        expect(() => (service as AnyService)._canView(publicActor, entity)).toThrow();
    });

    it('should allow owner to view their own PRIVATE listing', () => {
        const entity = makeExperienceEntity({ publicationStatus: PublicationStatusEnum.DRAFT });
        const service = makeService(entity);
        expect(() => (service as AnyService)._canView(ownerActor, entity)).not.toThrow();
    });
});

// ---------------------------------------------------------------------------
// ENTITY_NAME
// ---------------------------------------------------------------------------

describe('ExperienceService.ENTITY_NAME', () => {
    it('should be "experience"', () => {
        expect(ExperienceService.ENTITY_NAME).toBe('experience');
    });
});

// ---------------------------------------------------------------------------
// listOwn — owner-tier read inherited from BaseListingService (SPEC-249 T-005)
// ---------------------------------------------------------------------------

describe('ExperienceService.listOwn', () => {
    it("lists the owner's own non-deleted experience listings (hard-scoped to ownerId)", async () => {
        const entity = makeExperienceEntity();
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
// BETA-119 regression — _executeSearch forwards sort from ctx.pagination
// Before the fix, sortBy/sortOrder were destructured out of params (to _sortBy/
// _sortOrder) and discarded, so findAllWithRelations received only { page,
// pageSize } and built no ORDER BY — the public listing's sort dropdown was a
// silent no-op. BaseCrudRead.search republishes sort via ctx.pagination, so the
// service must read it from there.
// ---------------------------------------------------------------------------

describe('ExperienceService._executeSearch — BETA-119 regression (sort forwarded from ctx.pagination)', () => {
    it('forwards ctx.pagination.sortBy/sortOrder into the findAllWithRelations pagination argument', async () => {
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await (
            service as unknown as { _executeSearch: (...args: unknown[]) => unknown }
        )._executeSearch({}, staffActor, {
            pagination: { page: 1, pageSize: 10, sortBy: 'averageRating', sortOrder: 'desc' }
        });

        // arg[2] is the pagination options object in findAllWithRelations
        expect(mockFindAllWithRelations.mock.calls[0]?.[2]).toMatchObject({
            page: 1,
            pageSize: 10,
            sortBy: 'averageRating',
            sortOrder: 'desc'
        });
    });

    it('leaves sortBy/sortOrder undefined when ctx has no pagination (no ORDER BY forced)', async () => {
        const entity = makeExperienceEntity();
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
// Price on request stores NULL (HOS-1943)
// ---------------------------------------------------------------------------

describe('ExperienceService — price on request stores priceFrom = null (HOS-1943)', () => {
    it('nulls the price when the owner turns "a consultar" on, even if a price is sent', async () => {
        // Arrange
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // Act
        const result = await service.updateOwn(
            ENTITY_ID,
            { isPriceOnRequest: true, priceFrom: 150000 },
            ownerActor
        );

        // Assert
        expect(result.error).toBeUndefined();
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.isPriceOnRequest).toBe(true);
        expect(updatePayload.priceFrom).toBeNull();
    });

    it('drops a price sent alone for a listing that is already "a consultar"', async () => {
        // Arrange
        const entity = makeExperienceEntity({ isPriceOnRequest: true, priceFrom: null });
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // Act
        const result = await service.updateOwn(ENTITY_ID, { priceFrom: 90000 }, ownerActor);

        // Assert
        expect(result.error).toBeUndefined();
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.priceFrom).toBeNull();
    });

    it('keeps the price when the listing has a real price', async () => {
        // Arrange
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // Act
        const result = await service.updateOwn(
            ENTITY_ID,
            { isPriceOnRequest: false, priceFrom: 90000 },
            ownerActor
        );

        // Assert
        expect(result.error).toBeUndefined();
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.priceFrom).toBe(90000);
    });

    it('creates an on-request listing with priceFrom = null even if the form sent a number', async () => {
        // Arrange
        const service = makeService(null);
        const mockCreate = (service as AnyService).model.create;

        // Act
        const result = await service.create(staffActor, {
            name: 'Guía de carnaval',
            slug: 'guia-de-carnaval',
            summary: 'Un recorrido guiado por el carnaval.',
            description: 'Un recorrido guiado por el corsódromo y los talleres de trajes.',
            type: ExperienceTypeEnum.TOUR_GUIDE,
            priceFrom: 0,
            priceUnit: null,
            isPriceOnRequest: true,
            ownerId: OWNER_ID,
            destinationId: DEST_ID
        } as AnyService);

        // Assert
        expect(result.error).toBeUndefined();
        const createPayload = (mockCreate.mock.calls[0]?.[0] ?? {}) as Record<string, unknown>;
        expect(createPayload.priceFrom).toBeNull();
    });
});

describe('ExperienceService — a priced listing cannot end up with a null price (HOS-1943 review)', () => {
    it('rejects a PATCH that clears the price of a listing that is not on request', async () => {
        // Arrange
        const entity = makeExperienceEntity();
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // Act
        const result = await service.updateOwn(ENTITY_ID, { priceFrom: null }, ownerActor);

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('rejects turning "a consultar" off without sending a price', async () => {
        // Arrange
        const entity = makeExperienceEntity({ isPriceOnRequest: true, priceFrom: null });
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // Act
        const result = await service.updateOwn(ENTITY_ID, { isPriceOnRequest: false }, ownerActor);

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('rejects turning the flag off and clearing the price in the same PATCH', async () => {
        // Arrange
        const entity = makeExperienceEntity({ isPriceOnRequest: true, priceFrom: null });
        const service = makeService(entity);

        // Act
        const result = await service.updateOwn(
            ENTITY_ID,
            { isPriceOnRequest: false, priceFrom: null },
            ownerActor
        );

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
    });

    it('allows a null price on a listing that stays "a consultar"', async () => {
        // Arrange
        const entity = makeExperienceEntity({ isPriceOnRequest: true, priceFrom: null });
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // Act
        const result = await service.updateOwn(ENTITY_ID, { priceFrom: null }, ownerActor);

        // Assert
        expect(result.error).toBeUndefined();
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.priceFrom).toBeNull();
    });

    it('allows turning the flag off while also sending a price', async () => {
        // Arrange
        const entity = makeExperienceEntity({ isPriceOnRequest: true, priceFrom: null });
        const service = makeService(entity);
        const mockUpdate = (service as AnyService).model.update;

        // Act
        const result = await service.updateOwn(
            ENTITY_ID,
            { isPriceOnRequest: false, priceFrom: 90000 },
            ownerActor
        );

        // Assert
        expect(result.error).toBeUndefined();
        const updatePayload = (mockUpdate.mock.calls[0]?.[1] ?? {}) as Record<string, unknown>;
        expect(updatePayload.isPriceOnRequest).toBe(false);
        expect(updatePayload.priceFrom).toBe(90000);
    });
});

// ---------------------------------------------------------------------------
// verifyListing: the admin verification badge (HOS-3048, mirrors
// AccommodationService.verifyAccommodation)
// ---------------------------------------------------------------------------

describe('ExperienceService.verifyListing', () => {
    const verifierActor: Actor = {
        id: 'verifier-uuid-1',
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.EXPERIENCE_VERIFY]
    };

    it('verifies: stamps isVerified, verifiedAt and the actor id', async () => {
        // Arrange
        const service = makeService(makeExperienceEntity());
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
        const service = makeService(makeExperienceEntity({ isVerified: true }));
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
        const service = makeService(makeExperienceEntity());
        const model = (service as AnyService).model;
        const otherVerticalActor: Actor = {
            id: 'verifier-uuid-2',
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.VENUE_VERIFY]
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
