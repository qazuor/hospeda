/**
 * junctionSync.test.ts
 *
 * Tests for the SPEC-172 junction sync contract:
 * - amenityIds / featureIds on AccommodationService.create and .update
 *
 * Contract under test (owner-locked):
 *  - undefined → leave existing rows untouched (R-1 regression)
 *  - []         → delete all
 *  - [ids]      → sync to exact set (delete-absent, insert-missing)
 *  - unknown ID → reject with VALIDATION_ERROR, roll back entire tx
 *
 * All tests are unit tests — models are mocked, no real DB.
 *
 * IMPORTANT: tests that include amenityIds / featureIds must pass a ctx.tx stub to
 * avoid triggering withServiceTransaction (which requires initializeDb()). Tests that
 * omit those fields exercise the no-op path and do NOT need a tx.
 */

import type {
    AccommodationModel,
    AmenityModel,
    DrizzleClient,
    FeatureModel,
    RAccommodationAmenityModel,
    RAccommodationFeatureModel
} from '@repo/db';
import { DestinationTypeEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import {
    syncAmenityJunction,
    syncFeatureJunction
} from '../../../src/services/accommodation/accommodation.junction-sync';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';

// The function of complexes and hotels is off, as today: these fixtures are common listings of
// class HOTEL, the only ones that ask for it (HOS-4470).
vi.mock('../../../src/services/accommodation-unit/accommodation-families-flag', () => ({
    canUseAccommodationFamilies: async () => false
}));

/**
 * FIX 1 (SPEC-204): AccommodationService.create() now opens a transaction when
 * `media` is present. Mock withServiceTransaction so the R-1 regression test
 * (undefined amenityIds/featureIds, no ctx) works without a real DB.
 * Tests that pass ctxWithTx directly bypass withServiceTransaction entirely.
 */
vi.mock('../../../src/utils/transaction', () => ({
    withServiceTransaction: vi.fn(
        async (
            fn: (ctx: { tx: object; hookState: Record<string, unknown> }) => Promise<unknown>,
            baseCtx?: { hookState?: Record<string, unknown> }
        ) => {
            const ctx = {
                ...baseCtx,
                // The update locks its row first (HOS-55).
                tx: { execute: async () => ({ rows: [] }) },
                hookState: baseCtx?.hookState ?? {}
            };
            try {
                return await fn(ctx as never);
            } catch (err) {
                // runWithLoggingAndValidation re-throws ServiceError when ctx.tx is truthy.
                // Wrap back into { error } for unit test assertions.
                if (
                    err !== null &&
                    typeof err === 'object' &&
                    'code' in err &&
                    'name' in err &&
                    (err as { name: string }).name === 'ServiceError'
                ) {
                    return { error: err };
                }
                throw err;
            }
        }
    )
}));

import {
    createMockAccommodation,
    createMockAccommodationCreateInput
} from '../../factories/accommodationFactory';
import { createAdminActor } from '../../factories/actorFactory';
import { createMockBaseModel } from '../../factories/baseServiceFactory';
import { createLoggerMock, makeMediaModelStub } from '../../utils/modelMockFactory';

// HOS-296: `_afterUpdate` grants the owner the HOST hat when a listing becomes
// ACTIVE, and the grant is no longer best-effort — a failure fails the update.
// These suites mock every other DB touchpoint, so the primitive is stubbed here
// too; the grant's own behaviour is covered by `roleAssignment.test.ts`.
vi.mock('../../../src/services/user-role/user-role.service.js', () => ({
    grantRole: vi.fn().mockResolvedValue({ data: undefined }),
    // HOS-296: the module also exports the read primitive, and the
    // billing-exempt-owner branch calls it. A module mock that omits it turns
    // that branch into "getUserRoles is not a function" — an INTERNAL_ERROR
    // that looks nothing like a role problem.
    getUserRoles: vi.fn().mockResolvedValue([])
}));

// ─── UUIDs used in tests (must be valid UUID v4) ────────────────────────────

const UUID_AMENITY_A = 'cd53fa0f-0b3f-4a0e-b559-0c13b553cf73';
const UUID_AMENITY_B = '98e8101c-c791-43e1-8666-dcbc39c33144';
const UUID_AMENITY_C = 'b69b2659-84c1-45b0-b359-d5258ef2e2b5';
const UUID_AMENITY_UNKNOWN = '5a9a8ced-15aa-4a55-8261-8b4c6093ed22';
const UUID_FEATURE_A = '1aea3c16-9eae-4dd5-8231-4d01352ca211';
const UUID_FEATURE_UNKNOWN = '31cc8538-5a19-4c3b-8d1b-37b7353aba85';
const UUID_FEATURE_B = '8172442f-03f9-450f-86ca-7704c0cef27f';

// ─── helpers ────────────────────────────────────────────────────────────────

const mockLogger = createLoggerMock();

/** Creates a minimal mock for the junction models. */
function createMockJunctionModel() {
    return {
        findAll: vi.fn().mockResolvedValue({ items: [], total: 0 }),
        create: vi.fn().mockResolvedValue({}),
        hardDelete: vi.fn().mockResolvedValue(1),
        findById: vi.fn(),
        findOne: vi.fn(),
        update: vi.fn(),
        softDelete: vi.fn()
    };
}

/**
 * Creates a minimal mock for the catalog models.
 *
 * HOS-321: `validateCatalogIds` now batches through `findByIds` instead of one
 * `findById` per id. `findByIds` here delegates to `findById` so the existing
 * `(amenityModel.findById as Mock).mockResolvedValue(null)` stubs keep meaning
 * "this catalog id does not exist" — the id is echoed back rather than reading
 * it off the canned row, which is the same id-shaped answer a real batch
 * lookup gives.
 */
function createMockCatalogModel() {
    const model = {
        findById: vi.fn().mockResolvedValue({ id: 'catalog-id' }), // exists by default
        findByIds: vi.fn(),
        findAll: vi.fn().mockResolvedValue({ items: [], total: 0 }),
        create: vi.fn(),
        update: vi.fn(),
        hardDelete: vi.fn(),
        softDelete: vi.fn()
    };

    model.findByIds.mockImplementation(async (ids: readonly string[]) => {
        const rows = await Promise.all(
            ids.map(async (id) => ((await model.findById(id)) ? { id } : null))
        );
        return rows.filter((row): row is { id: string } => row !== null);
    });

    return model;
}

/**
 * A stub DrizzleClient-shaped object that satisfies the type without a real DB.
 * We cast to DrizzleClient so the service's `ctx.tx` check passes.
 */
const mockTx = {
    execute: vi.fn().mockResolvedValue({ rows: [] }),
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn()
} as unknown as DrizzleClient;

/** ServiceContext with a stubbed tx so junction sync can run without a real DB. */
const ctxWithTx = { tx: mockTx, hookState: {} };

// ─── fixtures ────────────────────────────────────────────────────────────────

interface Fixtures {
    service: AccommodationService;
    model: ReturnType<typeof createMockBaseModel>;
    rAmenityModel: ReturnType<typeof createMockJunctionModel>;
    rFeatureModel: ReturnType<typeof createMockJunctionModel>;
    amenityModel: ReturnType<typeof createMockCatalogModel>;
    featureCatalogModel: ReturnType<typeof createMockCatalogModel>;
}

function buildFixtures(): Fixtures {
    const model = createMockBaseModel();
    const rAmenityModel = createMockJunctionModel();
    const rFeatureModel = createMockJunctionModel();
    const amenityModel = createMockCatalogModel();
    const featureCatalogModel = createMockCatalogModel();

    const service = new AccommodationService(
        { logger: mockLogger },
        model as unknown as AccommodationModel,
        null,
        undefined,
        null,
        rAmenityModel as unknown as RAccommodationAmenityModel,
        rFeatureModel as unknown as RAccommodationFeatureModel,
        amenityModel as unknown as AmenityModel,
        featureCatalogModel as unknown as FeatureModel,
        // biome-ignore lint/suspicious/noExplicitAny: test stub
        makeMediaModelStub() as any
    );

    // Stub internal dependencies that touch the real DB.
    // @ts-expect-error: override for test
    service.destinationService = {
        updateAccommodationsCount: vi.fn().mockResolvedValue(undefined)
    };
    // @ts-expect-error: override for test
    service._destinationModel = {
        findById: vi.fn().mockResolvedValue({ destinationType: DestinationTypeEnum.CITY })
    };

    return { service, model, rAmenityModel, rFeatureModel, amenityModel, featureCatalogModel };
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe('AccommodationService junction sync (SPEC-172)', () => {
    let fixtures: Fixtures;
    const actor = createAdminActor();

    beforeEach(() => {
        vi.clearAllMocks();
        fixtures = buildFixtures();
    });

    // ── CREATE ─────────────────────────────────────────────────────────────

    describe('create()', () => {
        it('should insert amenity and feature junction rows when both ids are provided', async () => {
            // Arrange
            const {
                service,
                model,
                rAmenityModel,
                rFeatureModel,
                amenityModel,
                featureCatalogModel
            } = fixtures;

            const created = createMockAccommodation({ id: 'acc-001', slug: 'mock-slug' });
            (model.create as Mock).mockResolvedValue(created);
            (model.findById as Mock).mockResolvedValue(created);

            (amenityModel.findById as Mock).mockResolvedValue({ id: UUID_AMENITY_A });
            (featureCatalogModel.findById as Mock).mockResolvedValue({ id: UUID_FEATURE_A });

            const input = createMockAccommodationCreateInput({
                reviewsCount: 0,
                averageRating: 0,
                tags: [],
                amenityIds: [UUID_AMENITY_A],
                featureIds: [UUID_FEATURE_A]
            });

            // Act — pass ctxWithTx to bypass withServiceTransaction (no real DB needed)
            const result = await service.create(actor, input, ctxWithTx);

            // Assert — no service error
            expect(result.error).toBeUndefined();

            // Amenity junction was inserted.
            expect(rAmenityModel.create).toHaveBeenCalledWith(
                expect.objectContaining({ accommodationId: 'acc-001', amenityId: UUID_AMENITY_A }),
                mockTx
            );

            // Feature junction was inserted.
            expect(rFeatureModel.create).toHaveBeenCalledWith(
                expect.objectContaining({ accommodationId: 'acc-001', featureId: UUID_FEATURE_A }),
                mockTx
            );
        });

        it('R-1 regression: undefined amenityIds/featureIds does NOT touch junction tables', async () => {
            // Arrange — no amenityIds / featureIds in input
            const { service, model, rAmenityModel, rFeatureModel } = fixtures;
            const created = createMockAccommodation({ id: 'acc-001', slug: 'mock-slug' });
            (model.create as Mock).mockResolvedValue(created);
            (model.findById as Mock).mockResolvedValue(created);

            const input = createMockAccommodationCreateInput({
                reviewsCount: 0,
                averageRating: 0,
                tags: []
                // amenityIds and featureIds intentionally absent
            });

            // Act — no tx needed because no junction sync
            const result = await service.create(actor, input);

            // Assert
            expect(result.error).toBeUndefined();
            expect(rAmenityModel.create).not.toHaveBeenCalled();
            expect(rAmenityModel.hardDelete).not.toHaveBeenCalled();
            expect(rFeatureModel.create).not.toHaveBeenCalled();
            expect(rFeatureModel.hardDelete).not.toHaveBeenCalled();
        });

        it('should throw VALIDATION_ERROR when an amenityId does not exist in catalog', async () => {
            // Arrange
            const { service, model, amenityModel } = fixtures;

            const created = createMockAccommodation({ id: 'acc-001', slug: 'mock-slug' });
            (model.create as Mock).mockResolvedValue(created);

            // Catalog lookup returns null → unknown ID
            (amenityModel.findById as Mock).mockResolvedValue(null);

            const input = createMockAccommodationCreateInput({
                reviewsCount: 0,
                averageRating: 0,
                tags: [],
                amenityIds: [UUID_AMENITY_UNKNOWN]
            });

            // Act + Assert — when ctx.tx is present, runWithLoggingAndValidation re-throws
            // ServiceErrors so the transaction can roll back. We verify the correct error shape.
            await expect(service.create(actor, input, ctxWithTx)).rejects.toMatchObject({
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: expect.stringMatching(/amenity not found/i)
            });
        });

        it('should throw VALIDATION_ERROR when a featureId does not exist in catalog', async () => {
            // Arrange
            const { service, model, featureCatalogModel } = fixtures;

            const created = createMockAccommodation({ id: 'acc-001', slug: 'mock-slug' });
            (model.create as Mock).mockResolvedValue(created);

            // Catalog lookup returns null → unknown ID
            (featureCatalogModel.findById as Mock).mockResolvedValue(null);

            const input = createMockAccommodationCreateInput({
                reviewsCount: 0,
                averageRating: 0,
                tags: [],
                featureIds: [UUID_FEATURE_UNKNOWN]
            });

            // Act + Assert — same re-throw behavior inside ctx.tx
            await expect(service.create(actor, input, ctxWithTx)).rejects.toMatchObject({
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: expect.stringMatching(/feature not found/i)
            });
        });

        it('should call junctionModel.create zero times when empty arrays are provided', async () => {
            // Arrange — explicit empty arrays mean "clear all" on create
            const { service, model, rAmenityModel, rFeatureModel } = fixtures;
            const created = createMockAccommodation({ id: 'acc-001', slug: 'mock-slug' });
            (model.create as Mock).mockResolvedValue(created);
            (model.findById as Mock).mockResolvedValue(created);

            const input = createMockAccommodationCreateInput({
                reviewsCount: 0,
                averageRating: 0,
                tags: [],
                amenityIds: [],
                featureIds: []
            });

            // Act
            const result = await service.create(actor, input, ctxWithTx);

            // Assert — no inserts (nothing to insert), no deletes (nothing existed)
            expect(result.error).toBeUndefined();
            expect(rAmenityModel.create).not.toHaveBeenCalled();
            expect(rFeatureModel.create).not.toHaveBeenCalled();
        });
    });

    // ── UPDATE ────────────────────────────────────────────────────────────

    describe('update()', () => {
        it('R-1 regression: undefined amenityIds/featureIds does NOT touch junction tables', async () => {
            // Arrange — update payload has NO junction fields
            const { service, model, rAmenityModel, rFeatureModel } = fixtures;
            const existing = createMockAccommodation({ id: 'acc-001' });
            (model.findById as Mock).mockResolvedValue(existing);
            (model.update as Mock).mockResolvedValue({ ...existing, name: 'Updated' });

            // Act — no tx needed, no junction sync triggered
            const result = await service.update(actor, 'acc-001', { name: 'Updated' });

            // Assert — no junction calls at all
            expect(result.error).toBeUndefined();
            expect(rAmenityModel.findAll).not.toHaveBeenCalled();
            expect(rAmenityModel.create).not.toHaveBeenCalled();
            expect(rAmenityModel.hardDelete).not.toHaveBeenCalled();
            expect(rFeatureModel.findAll).not.toHaveBeenCalled();
            expect(rFeatureModel.create).not.toHaveBeenCalled();
            expect(rFeatureModel.hardDelete).not.toHaveBeenCalled();
        });

        it('should sync amenities: delete-absent and insert-added', async () => {
            // Arrange — existing: [A, B]; target: [B, C] → delete A, insert C
            const { service, model, rAmenityModel, amenityModel } = fixtures;

            const existing = createMockAccommodation({ id: 'acc-001' });
            (model.findById as Mock).mockResolvedValue(existing);
            (model.update as Mock).mockResolvedValue(existing);

            // Junction currently has A and B
            (rAmenityModel.findAll as Mock).mockResolvedValue({
                items: [
                    { accommodationId: 'acc-001', amenityId: UUID_AMENITY_A },
                    { accommodationId: 'acc-001', amenityId: UUID_AMENITY_B }
                ],
                total: 2
            });

            // All catalog IDs exist
            (amenityModel.findById as Mock).mockResolvedValue({ id: 'some-id' });

            // Act — target is [B, C], pass ctxWithTx to avoid opening a new tx
            const result = await service.update(
                actor,
                'acc-001',
                { amenityIds: [UUID_AMENITY_B, UUID_AMENITY_C] },
                ctxWithTx
            );

            // Assert
            expect(result.error).toBeUndefined();

            // A was deleted (not in target). HOS-321: deletes are batched into a
            // single `IN (...)` statement, so the id travels as an array.
            expect(rAmenityModel.hardDelete).toHaveBeenCalledWith(
                expect.objectContaining({
                    accommodationId: 'acc-001',
                    amenityId: [UUID_AMENITY_A]
                }),
                mockTx
            );

            // B was NOT deleted (present in both)
            const deleteCalls = (rAmenityModel.hardDelete as Mock).mock.calls;
            const deletedIds = deleteCalls.flatMap(
                (c: unknown[]) => (c[0] as Record<string, string[]>).amenityId
            );
            expect(deletedIds).not.toContain(UUID_AMENITY_B);

            // C was inserted (in target but not in existing)
            expect(rAmenityModel.create).toHaveBeenCalledWith(
                expect.objectContaining({ accommodationId: 'acc-001', amenityId: UUID_AMENITY_C }),
                mockTx
            );
        });

        it('should clear all amenity relations when amenityIds = []', async () => {
            // Arrange — existing has two amenities; target is []
            const { service, model, rAmenityModel } = fixtures;

            const existing = createMockAccommodation({ id: 'acc-001' });
            (model.findById as Mock).mockResolvedValue(existing);
            (model.update as Mock).mockResolvedValue(existing);

            (rAmenityModel.findAll as Mock).mockResolvedValue({
                items: [
                    { accommodationId: 'acc-001', amenityId: UUID_AMENITY_A },
                    { accommodationId: 'acc-001', amenityId: UUID_AMENITY_B }
                ],
                total: 2
            });

            // Act — clear all
            const result = await service.update(actor, 'acc-001', { amenityIds: [] }, ctxWithTx);

            // Assert — both deleted in ONE batched statement, none inserted
            expect(result.error).toBeUndefined();
            expect(rAmenityModel.hardDelete).toHaveBeenCalledTimes(1);
            expect(rAmenityModel.hardDelete).toHaveBeenCalledWith(
                expect.objectContaining({
                    accommodationId: 'acc-001',
                    amenityId: expect.arrayContaining([UUID_AMENITY_A, UUID_AMENITY_B])
                }),
                mockTx
            );
            expect(rAmenityModel.create).not.toHaveBeenCalled();
        });

        it('should clear all feature relations when featureIds = []', async () => {
            // Arrange
            const { service, model, rFeatureModel } = fixtures;

            const existing = createMockAccommodation({ id: 'acc-001' });
            (model.findById as Mock).mockResolvedValue(existing);
            (model.update as Mock).mockResolvedValue(existing);

            (rFeatureModel.findAll as Mock).mockResolvedValue({
                items: [{ accommodationId: 'acc-001', featureId: UUID_FEATURE_A }],
                total: 1
            });

            // Act
            const result = await service.update(actor, 'acc-001', { featureIds: [] }, ctxWithTx);

            // Assert
            expect(result.error).toBeUndefined();
            expect(rFeatureModel.hardDelete).toHaveBeenCalledTimes(1);
            expect(rFeatureModel.create).not.toHaveBeenCalled();
        });

        it('should be idempotent: syncing the same ids twice produces no extra inserts/deletes', async () => {
            // Arrange — existing has [A]; target is [A] → no changes
            const { service, model, rAmenityModel, amenityModel } = fixtures;

            const existing = createMockAccommodation({ id: 'acc-001' });
            (model.findById as Mock).mockResolvedValue(existing);
            (model.update as Mock).mockResolvedValue(existing);

            (rAmenityModel.findAll as Mock).mockResolvedValue({
                items: [{ accommodationId: 'acc-001', amenityId: UUID_AMENITY_A }],
                total: 1
            });
            (amenityModel.findById as Mock).mockResolvedValue({ id: UUID_AMENITY_A });

            // Act
            const result = await service.update(
                actor,
                'acc-001',
                { amenityIds: [UUID_AMENITY_A] },
                ctxWithTx
            );

            // Assert — no deletes and no inserts (A already exists in target)
            expect(result.error).toBeUndefined();
            expect(rAmenityModel.hardDelete).not.toHaveBeenCalled();
            expect(rAmenityModel.create).not.toHaveBeenCalled();
        });

        it('should throw VALIDATION_ERROR when an unknown amenityId is provided on update', async () => {
            // Arrange
            const { service, model, amenityModel } = fixtures;

            const existing = createMockAccommodation({ id: 'acc-001' });
            (model.findById as Mock).mockResolvedValue(existing);
            (model.update as Mock).mockResolvedValue(existing);

            // Catalog says unknown ID does not exist
            (amenityModel.findById as Mock).mockResolvedValue(null);

            // Act + Assert — ServiceError is re-thrown when ctx.tx is present
            await expect(
                service.update(actor, 'acc-001', { amenityIds: [UUID_AMENITY_UNKNOWN] }, ctxWithTx)
            ).rejects.toMatchObject({
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: expect.stringMatching(/amenity not found/i)
            });
        });

        it('should throw VALIDATION_ERROR when an unknown featureId is provided on update', async () => {
            // Arrange
            const { service, model, featureCatalogModel } = fixtures;

            const existing = createMockAccommodation({ id: 'acc-001' });
            (model.findById as Mock).mockResolvedValue(existing);
            (model.update as Mock).mockResolvedValue(existing);

            (featureCatalogModel.findById as Mock).mockResolvedValue(null);

            // Act + Assert — ServiceError is re-thrown when ctx.tx is present
            await expect(
                service.update(actor, 'acc-001', { featureIds: [UUID_FEATURE_UNKNOWN] }, ctxWithTx)
            ).rejects.toMatchObject({
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: expect.stringMatching(/feature not found/i)
            });
        });

        it('should sync both amenities and features simultaneously', async () => {
            // Arrange — update payload has both amenityIds and featureIds
            const {
                service,
                model,
                rAmenityModel,
                rFeatureModel,
                amenityModel,
                featureCatalogModel
            } = fixtures;

            const existing = createMockAccommodation({ id: 'acc-001' });
            (model.findById as Mock).mockResolvedValue(existing);
            (model.update as Mock).mockResolvedValue(existing);

            // Both junction tables start empty
            (rAmenityModel.findAll as Mock).mockResolvedValue({ items: [], total: 0 });
            (rFeatureModel.findAll as Mock).mockResolvedValue({ items: [], total: 0 });

            (amenityModel.findById as Mock).mockResolvedValue({ id: UUID_AMENITY_A });
            (featureCatalogModel.findById as Mock).mockResolvedValue({ id: UUID_FEATURE_B });

            // Act
            const result = await service.update(
                actor,
                'acc-001',
                {
                    amenityIds: [UUID_AMENITY_A],
                    featureIds: [UUID_FEATURE_B]
                },
                ctxWithTx
            );

            // Assert — both junctions were populated
            expect(result.error).toBeUndefined();
            expect(rAmenityModel.create).toHaveBeenCalledOnce();
            expect(rFeatureModel.create).toHaveBeenCalledOnce();
        });
    });
});

// ─── HOS-2058: per-amenity relation attributes ───────────────────────────────

describe('AccommodationService amenityAttributes (HOS-2058)', () => {
    const actor = createAdminActor();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('amenityAttributes alone (no amenityIds) updates the linked rows', async () => {
        // Arrange — A is linked with no attributes declared yet.
        const { service, model, rAmenityModel } = buildFixtures();
        const existing = createMockAccommodation({ id: 'acc-001' });
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue(existing);
        (rAmenityModel.findAll as Mock).mockResolvedValue({
            items: [{ accommodationId: 'acc-001', amenityId: UUID_AMENITY_A }],
            total: 1
        });

        // Act
        const result = await service.update(
            actor,
            'acc-001',
            {
                amenityAttributes: [
                    { amenityId: UUID_AMENITY_A, scope: 'private', availability: 'seasonal' }
                ]
            } as never,
            ctxWithTx
        );

        // Assert
        expect(result.error).toBeUndefined();
        expect(rAmenityModel.update).toHaveBeenCalledWith(
            { accommodationId: 'acc-001', amenityId: UUID_AMENITY_A },
            { scope: 'private', availability: 'seasonal' },
            mockTx
        );
        expect(rAmenityModel.create).not.toHaveBeenCalled();
        expect(rAmenityModel.hardDelete).not.toHaveBeenCalled();
    });

    it('never forwards amenityAttributes to the accommodations row update', async () => {
        const { service, model, rAmenityModel } = buildFixtures();
        const existing = createMockAccommodation({ id: 'acc-001' });
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue(existing);
        (rAmenityModel.findAll as Mock).mockResolvedValue({
            items: [{ accommodationId: 'acc-001', amenityId: UUID_AMENITY_A }],
            total: 1
        });

        await service.update(
            actor,
            'acc-001',
            {
                name: 'Renamed',
                amenityAttributes: [{ amenityId: UUID_AMENITY_A, scope: 'shared' }]
            } as never,
            ctxWithTx
        );

        const rowPayloads = (model.update as Mock).mock.calls.map(
            (call: unknown[]) => call[1] as Record<string, unknown>
        );
        expect(rowPayloads.length).toBeGreaterThan(0);
        for (const payload of rowPayloads) {
            expect(payload.amenityAttributes).toBeUndefined();
        }
    });

    it('rejects an attribute entry for an amenity that is not linked', async () => {
        const { service, model, rAmenityModel } = buildFixtures();
        const existing = createMockAccommodation({ id: 'acc-001' });
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue(existing);
        (rAmenityModel.findAll as Mock).mockResolvedValue({
            items: [{ accommodationId: 'acc-001', amenityId: UUID_AMENITY_A }],
            total: 1
        });

        const result = await service
            .update(
                actor,
                'acc-001',
                {
                    amenityAttributes: [{ amenityId: UUID_AMENITY_B, scope: 'shared' }]
                } as never,
                ctxWithTx
            )
            .catch((error: unknown) => ({ error }));

        expect((result as { error?: { code?: string } }).error?.code).toBe(
            ServiceErrorCode.VALIDATION_ERROR
        );
        expect(rAmenityModel.update).not.toHaveBeenCalled();
    });
});

// ─── HOS-2067: retired (soft-deleted) catalog ids ────────────────────────────

describe('accommodation junction sync: retired catalog ids (HOS-2067)', () => {
    const ACC_ID = '11111111-1111-4111-8111-111111111111';
    const RETIRED = 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a1';
    const KEPT = 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000b2';

    /** Catalog stub returning `RETIRED` as soft-deleted and `KEPT` as live. */
    const retiringCatalog = () => ({
        findByIds: vi.fn(async (ids: readonly string[]) =>
            ids.map((id) => ({ id, deletedAt: id === RETIRED ? new Date() : null }))
        )
    });

    const junction = (key: 'amenityId' | 'featureId', linked: readonly string[]) => ({
        findAll: vi.fn(async () => ({
            items: linked.map((id) => ({ accommodationId: ACC_ID, [key]: id })),
            total: linked.length
        })),
        create: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
        hardDelete: vi.fn().mockResolvedValue(1)
    });

    it('rejects a NEW retired amenity id; the live relation is not deleted', async () => {
        // Arrange: stale form re-sends the retired id and omits the live one
        const rel = junction('amenityId', [KEPT]);

        // Act + Assert
        await expect(
            syncAmenityJunction({
                accommodationId: ACC_ID,
                amenityIds: [RETIRED],
                junctionModel: rel as unknown as RAccommodationAmenityModel,
                amenityModel: retiringCatalog() as unknown as AmenityModel,
                tx: mockTx
            })
        ).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            message: `amenity retired: ${RETIRED}`
        });
        expect(rel.hardDelete).not.toHaveBeenCalled();
        expect(rel.create).not.toHaveBeenCalled();
    });

    it('keeps an already-linked retired amenity relation', async () => {
        // Arrange
        const rel = junction('amenityId', [RETIRED]);

        // Act
        await syncAmenityJunction({
            accommodationId: ACC_ID,
            amenityIds: [RETIRED, KEPT],
            junctionModel: rel as unknown as RAccommodationAmenityModel,
            amenityModel: retiringCatalog() as unknown as AmenityModel,
            tx: mockTx
        });

        // Assert
        expect(rel.hardDelete).not.toHaveBeenCalled();
        expect(rel.create).toHaveBeenCalledTimes(1);
        expect(rel.create).toHaveBeenCalledWith(
            { accommodationId: ACC_ID, amenityId: KEPT, isOptional: false },
            mockTx
        );
        expect(rel.create).not.toHaveBeenCalledWith(
            expect.objectContaining({ amenityId: RETIRED }),
            expect.anything()
        );
    });

    it('rejects a NEW retired feature id and writes nothing', async () => {
        // Arrange
        const rel = junction('featureId', [KEPT]);

        // Act + Assert
        await expect(
            syncFeatureJunction({
                accommodationId: ACC_ID,
                featureIds: [RETIRED],
                junctionModel: rel as unknown as RAccommodationFeatureModel,
                featureModel: retiringCatalog() as unknown as FeatureModel,
                tx: mockTx
            })
        ).rejects.toMatchObject({ message: `feature retired: ${RETIRED}` });
        expect(rel.hardDelete).not.toHaveBeenCalled();
        expect(rel.create).not.toHaveBeenCalled();
    });

    it('keeps an already-linked retired feature relation', async () => {
        // Arrange
        const rel = junction('featureId', [RETIRED]);

        // Act
        await syncFeatureJunction({
            accommodationId: ACC_ID,
            featureIds: [RETIRED],
            junctionModel: rel as unknown as RAccommodationFeatureModel,
            featureModel: retiringCatalog() as unknown as FeatureModel,
            tx: mockTx
        });

        // Assert
        expect(rel.hardDelete).not.toHaveBeenCalledWith(
            expect.objectContaining({ featureId: expect.arrayContaining([RETIRED]) }),
            expect.anything()
        );
        expect(rel.hardDelete).not.toHaveBeenCalled();
        expect(rel.create).not.toHaveBeenCalled();
    });
});
