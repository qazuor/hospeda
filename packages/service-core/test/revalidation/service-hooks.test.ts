/**
 * service-hooks.test.ts
 *
 * Unit tests verifying that CRUD lifecycle hooks (_afterCreate, _afterUpdate,
 * _afterSoftDelete, _afterHardDelete, _afterRestore) call
 * `getRevalidationService()?.scheduleRevalidation()` with the correct entity type
 * and optional context fields (slug, destinationSlug).
 *
 * Covers 4 representative services: accommodation, destination, event, tag.
 * The pattern is identical across all 8 services — exhaustive coverage of all 8
 * would be redundant.
 *
 * Key behaviours under test:
 *  1. `scheduleRevalidation` is called with the right `entityType` after create/update.
 *  2. `scheduleRevalidation` is called (without `entitySlug`) after soft/hard delete.
 *  3. `scheduleRevalidation` is called with correct context after restore.
 *  4. Optional context fields (slug, destinationSlug) are passed correctly. Facet
 *     context (category, tagSlugs, accommodationType) is NOT forwarded since
 *     HOS-369 W1-1 — the collection cache tag covers every facet page for that
 *     entity type, so `EntityChangeData` no longer carries it.
 *  5. Optional chaining — if `getRevalidationService()` returns `undefined` no error is thrown.
 *  6. Fire-and-forget — the hook does NOT await the revalidation result (the service
 *     method resolves even when `scheduleRevalidation` is a no-op async function).
 */

import type { AccommodationModel, DestinationModel } from '@repo/db';
import { EventModel, REntityTagModel, TagModel } from '@repo/db';
import { DestinationTypeEnum, PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as accommodationHelpers from '../../src/services/accommodation/accommodation.helpers';
import { AccommodationService } from '../../src/services/accommodation/accommodation.service';
import { DestinationService } from '../../src/services/destination/destination.service';
import { EventService } from '../../src/services/event/event.service';
import { TagService } from '../../src/services/tag/tag.service';
import {
    createMockAccommodation,
    createMockAccommodationCreateInput
} from '../factories/accommodationFactory';
import { createActor, createAdminActor } from '../factories/actorFactory';
import { createMockBaseModel } from '../factories/baseServiceFactory';
import { createMockDestination } from '../factories/destinationFactory';
import { createEventUpdateInput, createMockEvent } from '../factories/eventFactory';
import { TagFactoryBuilder } from '../factories/tagFactory';

// The function of complexes and hotels is off, as today: the accommodation fixture is a common
// listing of class HOTEL, one of the few that ask for it (HOS-4470).
vi.mock('../../src/services/accommodation-unit/accommodation-families-flag', () => ({
    canUseAccommodationFamilies: async () => false
}));

// HOS-296: `_assignHostRoleIfNeeded` fires on every accommodation update and
// calls the role-write primitive, which opens a real transaction. These hook
// tests run with no database, so the whole primitive module is stubbed —
// nothing here is about roles.
vi.mock('../../src/services/user-role/user-role.service.js', () => ({
    grantRole: vi.fn().mockResolvedValue({ data: undefined }),
    getUserRoles: vi.fn().mockResolvedValue([])
}));

import { stubSlugHistory } from '../helpers/slug-history-doubles';
import { createLoggerMock, createTypedModelMock } from '../utils/modelMockFactory';
import { asMock } from '../utils/test-utils';

// ---------------------------------------------------------------------------
// Mock the revalidation singleton.
// vi.mock is hoisted by Vitest before imports, but its factory must be
// self-contained (cannot reference outer-scope variables).
// We use vi.fn() inside the factory and expose a module-level reference via
// `getRevalidationService` which we cast and configure in each beforeEach.
// ---------------------------------------------------------------------------

vi.mock('../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: vi.fn(),
    initializeRevalidationService: vi.fn(),
    _resetRevalidationService: vi.fn()
}));

// SPEC-204: AccommodationService.create()/update() now open a transaction when the
// payload includes `media` (the mock create-input factory always does). Unit tests
// have no real DB, so mock `withServiceTransaction` to run the callback inline with a
// truthy tx stub. This keeps the lifecycle hooks running (and thus scheduleRevalidation)
// without hitting Drizzle. The injected media-model stub swallows the shadow-write calls.
vi.mock('../../src/utils/transaction', () => ({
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

import { getRevalidationService } from '../../src/revalidation/revalidation-init.js';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const mockLogger = createLoggerMock();

/** A fresh scheduleRevalidation spy shared across tests in each describe block. */
let mockScheduleRevalidation: ReturnType<typeof vi.fn>;

/**
 * Resets all mock call counts between tests and configures `getRevalidationService`
 * to return a stub with a fresh `scheduleRevalidation` spy.
 */
function resetMocks(): void {
    vi.clearAllMocks();
    mockScheduleRevalidation = vi.fn();
    asMock(getRevalidationService).mockReturnValue({
        scheduleRevalidation: mockScheduleRevalidation
    });
}

// ===========================================================================
// AccommodationService
// ===========================================================================

describe('AccommodationService — revalidation hooks', () => {
    let service: AccommodationService;
    let model: ReturnType<typeof createMockBaseModel>;

    beforeEach(() => {
        resetMocks();
        vi.spyOn(accommodationHelpers, 'generateSlug').mockResolvedValue('mock-slug');
        model = createMockBaseModel();
        service = new AccommodationService({ logger: mockLogger }, model as AccommodationModel);
        // Prevent the internal DestinationService from calling the real DB
        // in _afterCreate and _afterSoftDelete.
        // @ts-expect-error: private field override for test isolation
        service.destinationService = {
            updateAccommodationsCount: vi.fn().mockResolvedValue(undefined)
        };
        // Prevent _destinationModel from calling the real DB in _resolveDestinationSlug
        // and _assertDestinationIsCity. Must include destinationType: CITY so the
        // CITY validation in _beforeCreate does not reject the input.
        // @ts-expect-error: private field override for test isolation
        service._destinationModel = {
            findById: vi.fn().mockResolvedValue({
                slug: 'mock-destination',
                destinationType: DestinationTypeEnum.CITY
            })
        };
        // SPEC-204: _afterCreate shadow-writes media via _accommodationMediaModel.
        // Stub it so the sync (running inside the mocked transaction) does not hit the real DB.
        // @ts-expect-error: private field override for test isolation
        service._accommodationMediaModel = {
            hardDelete: vi.fn().mockResolvedValue(undefined),
            create: vi.fn().mockResolvedValue(undefined),
            findByAccommodation: vi.fn().mockResolvedValue({ items: [], total: 0 }),
            findFeatured: vi.fn().mockResolvedValue(null)
        };
    });

    it('calls scheduleRevalidation with entityType "accommodation" after _afterCreate', async () => {
        const actor = createAdminActor();
        const mockAccommodation = createMockAccommodation({ slug: 'hotel-test' });
        const createInput = createMockAccommodationCreateInput({ slug: 'hotel-test' });
        asMock(model.create).mockResolvedValue(mockAccommodation);

        // createMockAccommodationCreateInput includes all required fields (destinationId, etc.)
        const result = await service.create(actor, createInput);

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'accommodation' })
        );
    });

    it('passes slug to scheduleRevalidation after _afterCreate', async () => {
        const actor = createAdminActor();
        const mockAccommodation = createMockAccommodation({
            slug: 'hotel-test',
            type: 'HOTEL' as import('@repo/schemas').AccommodationTypeEnum
        });
        const createInput = createMockAccommodationCreateInput({ slug: 'hotel-test' });
        asMock(model.create).mockResolvedValue(mockAccommodation);

        await service.create(actor, createInput);

        // HOS-369 W1-1: accommodationType is no longer forwarded -- the collection
        // cache tag (list-accom) covers every type-filter page, so a per-type
        // context field is dead weight in the slimmer EntityChangeData.
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({
                entityType: 'accommodation',
                slug: 'hotel-test'
            })
        );
    });

    it('calls scheduleRevalidation with entityType "accommodation" after _afterUpdate', async () => {
        const actor = createAdminActor();
        const id = 'acc-update-id';
        const existing = createMockAccommodation({ id, slug: 'hotel-test', deletedAt: undefined });
        asMock(model.findById).mockResolvedValue(existing);
        asMock(model.update).mockResolvedValue({ ...existing, name: 'New Name' });

        const result = await service.update(actor, id, { name: 'New Name' });

        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'accommodation' })
        );
    });

    it('calls scheduleRevalidation with entityType "accommodation" after _afterSoftDelete', async () => {
        const actor = createAdminActor();
        const id = 'acc-softdelete-id';
        asMock(model.findById).mockResolvedValue(
            createMockAccommodation({ id, deletedAt: undefined })
        );
        asMock(model.softDelete).mockResolvedValue(1);

        const result = await service.softDelete(actor, id);

        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'accommodation' })
        );
    });

    it('calls scheduleRevalidation with entityType "accommodation" after restore', async () => {
        const actor = createActor({ permissions: [PermissionEnum.ACCOMMODATION_RESTORE_ANY] });
        const id = 'acc-restore-id';
        const existing = createMockAccommodation({ id, slug: 'hotel-test', deletedAt: new Date() });
        // _beforeRestore calls findById to capture slug/type/destinationId
        asMock(model.findById).mockResolvedValue(existing);
        asMock(model.restore).mockResolvedValue(1);

        const result = await service.restore(actor, id);

        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'accommodation', slug: 'hotel-test' })
        );
    });

    // ── HOS-389: never schedule a purge for an entity we do not have ────────

    /**
     * `_afterRestore`, `_afterSoftDelete` and `_afterHardDelete` read their
     * entity out of `ctx.hookState`, and every field access used `?.`. With an
     * empty hookState the old code still called `scheduleRevalidation`, passing
     * `{ id: undefined, slug: undefined }` — a purge of nothing, and a NULL
     * `revalidation_log.entity_id`, which is the exact symptom HOS-424 exists to
     * prevent. The HOS-424 guard cannot see it: it asserts that a call site
     * forwarding `slug` also forwards `id`, and both KEYS were present. Nothing
     * checked their VALUES.
     *
     * **This state is not reachable through the public methods**, and the tests
     * below drive the hooks directly for that reason. `_before*` populates the
     * state under `if (entity && ctx.hookState)`: a falsy `entity` makes the
     * service answer NOT_FOUND long before the after-hook runs, and the base
     * runner always initialises `hookState` to `{}`. So this is hardening plus
     * the removal of the last three copies of the scheduling block — not a fix
     * for something users hit today. Asserting it through `softDelete()` would
     * have produced a test that passes because nothing ran.
     */
    it('_afterSoftDelete schedules nothing when the hook state is empty', async () => {
        // biome-ignore lint/suspicious/noExplicitAny: reaching a protected hook is the point
        const hooks = service as any;

        await hooks._afterSoftDelete({ count: 1 }, createAdminActor(), { hookState: {} });

        expect(mockScheduleRevalidation).not.toHaveBeenCalled();
    });

    it('_afterHardDelete schedules nothing when the hook state is empty', async () => {
        // biome-ignore lint/suspicious/noExplicitAny: reaching a protected hook is the point
        const hooks = service as any;

        await hooks._afterHardDelete({ count: 1 }, createAdminActor(), { hookState: {} });

        expect(mockScheduleRevalidation).not.toHaveBeenCalled();
    });

    it('_afterRestore schedules nothing when the hook state is empty', async () => {
        // biome-ignore lint/suspicious/noExplicitAny: reaching a protected hook is the point
        const hooks = service as any;

        await hooks._afterRestore({ count: 1 }, createAdminActor(), { hookState: {} });

        expect(mockScheduleRevalidation).not.toHaveBeenCalled();
    });

    it('_afterSoftDelete still carries a real id and slug when the state IS there', async () => {
        // The other half: proof the guard did not simply switch the feature off.
        // Asserted field by field rather than with `objectContaining`, which is
        // blind to a key whose value is undefined — the very blindness that let
        // this shape survive.
        // biome-ignore lint/suspicious/noExplicitAny: reaching a protected hook is the point
        const hooks = service as any;

        await hooks._afterSoftDelete({ count: 1 }, createAdminActor(), {
            hookState: {
                deletedEntity: { id: 'acc-real', slug: 'hotel-real', destinationId: undefined }
            }
        });

        expect(mockScheduleRevalidation).toHaveBeenCalledTimes(1);
        const [payload] = mockScheduleRevalidation.mock.calls[0] as [Record<string, unknown>];
        expect(payload.id).toBe('acc-real');
        expect(payload.slug).toBe('hotel-real');
        expect(payload.entityType).toBe('accommodation');
    });

    it('does NOT throw when getRevalidationService() returns undefined (optional chaining)', async () => {
        // Arrange — simulate the service not yet initialized
        asMock(getRevalidationService).mockReturnValue(undefined);
        const actor = createAdminActor();
        const id = 'acc-no-revalidation-id';
        const existing = createMockAccommodation({ id, slug: 'hotel-test', deletedAt: undefined });
        const updated = { ...existing, name: 'Safe Update' };
        asMock(model.findById).mockResolvedValue(existing);
        asMock(model.update).mockResolvedValue(updated);

        // Act & Assert — must resolve without throwing
        const result = await service.update(actor, id, { name: 'Safe Update' });
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).not.toHaveBeenCalled();
    });
});

// ===========================================================================
// DestinationService
// ===========================================================================

describe('DestinationService — revalidation hooks', () => {
    let service: DestinationService;
    let model: ReturnType<typeof createMockBaseModel>;

    beforeEach(() => {
        resetMocks();
        model = createMockBaseModel();
        service = new DestinationService({ logger: mockLogger }, model as DestinationModel);
        // HOS-3080: a slug rename records the retired slug; no DB here.
        stubSlugHistory({ service });
    });

    it('calls scheduleRevalidation with entityType "destination" after _afterCreate', async () => {
        // Arrange
        const actor = createActor({
            permissions: [PermissionEnum.DESTINATION_CREATE]
        });
        const mockDestination = createMockDestination({ slug: 'test-city' });
        // _beforeCreate calls model.findById to resolve parent — null means no parent
        asMock(model.findById).mockResolvedValue(null);
        asMock(model.create).mockResolvedValue(mockDestination);

        // Act
        const result = await service.create(actor, {
            slug: 'test-city',
            name: 'Test City',
            summary: 'A test city',
            description: 'A test city for unit testing purposes.',
            visibility: mockDestination.visibility,
            lifecycleState: mockDestination.lifecycleState,
            moderationState: mockDestination.moderationState,
            isFeatured: false,
            destinationType: mockDestination.destinationType,
            averageRating: undefined,
            accommodationsCount: 0,
            location: mockDestination.location ?? {
                state: 'Buenos Aires',
                country: 'Argentina',
                zipCode: 'C1000',
                coordinates: { lat: '-34', long: '-58' }
            }
        });

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'destination' })
        );
    });

    it('calls scheduleRevalidation with entityType "destination" after _afterUpdate', async () => {
        // Arrange
        const actor = createActor({
            permissions: [PermissionEnum.DESTINATION_UPDATE]
        });
        const id = 'dest-update-id';
        const existing = createMockDestination({ id, slug: 'test-city', deletedAt: undefined });
        const updated = { ...existing, name: 'Updated City' };
        asMock(model.findById).mockResolvedValue(existing);
        asMock(model.update).mockResolvedValue(updated);

        // Act
        const result = await service.update(actor, id, { name: 'Updated City' });

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'destination' })
        );
    });

    it('calls scheduleRevalidation with entityType "destination" after _afterSoftDelete', async () => {
        // Arrange
        const actor = createActor({
            permissions: [PermissionEnum.DESTINATION_DELETE]
        });
        const id = 'dest-softdelete-id';
        const existing = createMockDestination({ id, deletedAt: undefined });
        asMock(model.findById).mockResolvedValue(existing);
        asMock(model.softDelete).mockResolvedValue(1);

        // Act
        const result = await service.softDelete(actor, id);

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'destination' })
        );
    });

    it('calls scheduleRevalidation with entityType "destination" and slug after restore', async () => {
        // Arrange
        const actor = createActor({
            permissions: [PermissionEnum.DESTINATION_RESTORE]
        });
        const id = 'dest-restore-id';
        const existing = createMockDestination({ id, slug: 'test-city', deletedAt: new Date() });
        asMock(model.findById).mockResolvedValue(existing);
        asMock(model.restore).mockResolvedValue(1);

        // Act
        const result = await service.restore(actor, id);

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'destination', slug: 'test-city' })
        );
    });

    it('does NOT throw when getRevalidationService() returns undefined (optional chaining)', async () => {
        // Arrange
        asMock(getRevalidationService).mockReturnValue(undefined);
        const actor = createActor({
            permissions: [PermissionEnum.DESTINATION_UPDATE]
        });
        const id = 'dest-no-revalidation-id';
        const existing = createMockDestination({ id, slug: 'test-city', deletedAt: undefined });
        const updated = { ...existing, name: 'Safe Update' };
        asMock(model.findById).mockResolvedValue(existing);
        asMock(model.update).mockResolvedValue(updated);

        // Act & Assert
        const result = await service.update(actor, id, { name: 'Safe Update' });
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).not.toHaveBeenCalled();
    });

    // SPEC-092 T-021: hierarchy revalidation cascade test
    it('schedules revalidation for descendants when path changes (slug rename)', async () => {
        // Arrange: parent destination with 2 descendants. Renaming the slug
        // forces _beforeUpdate to set pendingPathUpdate, which _afterUpdate
        // should detect and cascade revalidation to descendants.
        const actor = createActor({
            permissions: [PermissionEnum.DESTINATION_UPDATE]
        });
        const parentId = 'dest-parent-id';
        const parent = createMockDestination({
            id: parentId,
            slug: 'old-slug',
            path: '/argentina/old-slug',
            deletedAt: undefined
        });
        const updated = { ...parent, slug: 'new-slug', path: '/argentina/new-slug' };
        const descendant1 = createMockDestination({
            id: 'desc-1',
            slug: 'desc-one',
            deletedAt: undefined
        });
        const descendant2 = createMockDestination({
            id: 'desc-2',
            slug: 'desc-two',
            deletedAt: undefined
        });
        asMock(model.findById).mockResolvedValue(parent);
        // findOne is called by _beforeUpdate to fetch current state
        asMock(
            (model as unknown as { findOne: ReturnType<typeof vi.fn> }).findOne
        ).mockResolvedValue(parent);
        asMock(model.update).mockResolvedValue(updated);
        // findDescendants is called from _afterUpdate when pendingPathUpdate is set
        asMock(
            (model as unknown as { findDescendants: ReturnType<typeof vi.fn> }).findDescendants
        ).mockResolvedValue([descendant1, descendant2]);

        // Act
        const result = await service.update(actor, parentId, { slug: 'new-slug' });

        // Assert
        expect(result.error).toBeUndefined();
        // Parent itself revalidated
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'destination', slug: 'new-slug' })
        );
        // Each descendant revalidated
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'destination', slug: 'desc-one' })
        );
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'destination', slug: 'desc-two' })
        );
        expect(
            (model as unknown as { findDescendants: ReturnType<typeof vi.fn> }).findDescendants
        ).toHaveBeenCalledWith(parentId, expect.any(Object));
    });

    it('does NOT cascade revalidation when path is unchanged (no pendingPathUpdate)', async () => {
        // Arrange: update name only, no parent or slug change → no pendingPathUpdate
        const actor = createActor({
            permissions: [PermissionEnum.DESTINATION_UPDATE]
        });
        const id = 'dest-no-cascade';
        const existing = createMockDestination({ id, slug: 'test-city', deletedAt: undefined });
        const updated = { ...existing, name: 'Renamed City' };
        asMock(model.findById).mockResolvedValue(existing);
        asMock(model.update).mockResolvedValue(updated);
        const findDescendants = (model as unknown as { findDescendants: ReturnType<typeof vi.fn> })
            .findDescendants;

        // Act
        const result = await service.update(actor, id, { name: 'Renamed City' });

        // Assert
        expect(result.error).toBeUndefined();
        // Parent revalidated, but findDescendants should NOT be called
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'destination', slug: 'test-city' })
        );
        expect(findDescendants).not.toHaveBeenCalled();
    });
});

// ===========================================================================
// EventService
// ===========================================================================

describe('EventService — revalidation hooks', () => {
    let service: EventService;
    let modelMock: EventModel;

    beforeEach(() => {
        resetMocks();
        // EventService takes the model via ctx.model (not as a second constructor arg)
        modelMock = createTypedModelMock(EventModel, [
            'create',
            'findById',
            'findOne',
            'update',
            'softDelete',
            'restore'
        ]);
        service = new EventService({ model: modelMock, logger: mockLogger });
    });

    it('calls scheduleRevalidation with entityType "event" after _afterCreate', async () => {
        // Arrange
        const actor = createActor({ permissions: [PermissionEnum.EVENT_CREATE] });
        const mockEvent = createMockEvent({ slug: 'festival-test' });
        asMock(modelMock.findOne).mockResolvedValue(null); // slug uniqueness check in _beforeCreate
        asMock(modelMock.create).mockResolvedValue(mockEvent);

        // Act
        const result = await service.create(actor, {
            slug: mockEvent.slug,
            name: mockEvent.name,
            summary: mockEvent.summary ?? 'Test event',
            description: mockEvent.description ?? 'A test event description for validation',
            category: mockEvent.category,
            date: mockEvent.date,
            authorId: mockEvent.authorId,
            locationId: mockEvent.locationId,
            organizerId: mockEvent.organizerId,
            visibility: mockEvent.visibility,
            lifecycleState: mockEvent.lifecycleState,
            moderationState: mockEvent.moderationState,
            isFeatured: false
        });

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'event' })
        );
    });

    it('calls scheduleRevalidation with entityType "event" after _afterUpdate', async () => {
        // Arrange — use createEventUpdateInput which includes category+date needed for slug regen
        const actor = createActor({ permissions: [PermissionEnum.EVENT_UPDATE] });
        const id = 'event-update-id';
        const existing = createMockEvent({ id, slug: 'festival-test', deletedAt: undefined });
        const updateInput = createEventUpdateInput();
        asMock(modelMock.findById).mockResolvedValue(existing);
        asMock(modelMock.update).mockResolvedValue({ ...existing, ...updateInput });
        // _beforeUpdate calls generateEventSlug which calls EventModel.prototype.findOne
        vi.spyOn(EventModel.prototype, 'findOne').mockResolvedValue(null);

        // Act
        const result = await service.update(actor, id, updateInput);

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'event' })
        );
    });

    it('calls scheduleRevalidation with entityType "event" after _afterSoftDelete', async () => {
        // Arrange
        const actor = createActor({ permissions: [PermissionEnum.EVENT_DELETE] });
        const id = 'event-softdelete-id';
        const existing = createMockEvent({ id, deletedAt: undefined });
        asMock(modelMock.findById).mockResolvedValue(existing);
        asMock(modelMock.softDelete).mockResolvedValue(1);

        // Act
        const result = await service.softDelete(actor, id);

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'event' })
        );
    });

    it('passes slug to scheduleRevalidation after _afterCreate', async () => {
        // Arrange
        const actor = createActor({ permissions: [PermissionEnum.EVENT_CREATE] });
        const mockEvent = createMockEvent({
            slug: 'festival-test',
            category: 'FESTIVAL' as import('@repo/schemas').EventCategoryEnum
        });
        asMock(modelMock.findOne).mockResolvedValue(null);
        asMock(modelMock.create).mockResolvedValue(mockEvent);

        // Act
        const result = await service.create(actor, {
            slug: mockEvent.slug,
            name: mockEvent.name,
            summary: mockEvent.summary ?? 'Test event',
            description: mockEvent.description ?? 'A test event description for validation',
            category: mockEvent.category,
            date: mockEvent.date,
            authorId: mockEvent.authorId,
            locationId: mockEvent.locationId,
            organizerId: mockEvent.organizerId,
            visibility: mockEvent.visibility,
            lifecycleState: mockEvent.lifecycleState,
            moderationState: mockEvent.moderationState,
            isFeatured: false
        });

        // Assert
        expect(result.error).toBeUndefined();
        // HOS-369 W1-1: category is no longer forwarded -- the collection cache
        // tag (list-event) covers every category-filter page, so a per-category
        // context field is dead weight in the slimmer EntityChangeData.
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({
                entityType: 'event',
                slug: 'festival-test'
            })
        );
    });

    it('calls scheduleRevalidation with entityType "event" and slug after restore', async () => {
        // Arrange
        const actor = createActor({ permissions: [PermissionEnum.EVENT_RESTORE] });
        const id = 'event-restore-id';
        const existing = createMockEvent({ id, slug: 'festival-test', deletedAt: new Date() });
        asMock(modelMock.findById).mockResolvedValue(existing);
        asMock(modelMock.restore).mockResolvedValue(1);

        // Act
        const result = await service.restore(actor, id);

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'event', slug: 'festival-test' })
        );
    });

    it('does NOT throw when getRevalidationService() returns undefined (optional chaining)', async () => {
        // Arrange
        asMock(getRevalidationService).mockReturnValue(undefined);
        const actor = createActor({ permissions: [PermissionEnum.EVENT_UPDATE] });
        const id = 'event-no-revalidation-id';
        const existing = createMockEvent({ id, slug: 'festival-test', deletedAt: undefined });
        const updateInput = createEventUpdateInput();
        asMock(modelMock.findById).mockResolvedValue(existing);
        asMock(modelMock.update).mockResolvedValue({ ...existing, ...updateInput });
        vi.spyOn(EventModel.prototype, 'findOne').mockResolvedValue(null);

        // Act & Assert
        const result = await service.update(actor, id, updateInput);
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).not.toHaveBeenCalled();
    });
});

// ===========================================================================
// TagService
// ===========================================================================

describe('TagService — revalidation hooks (SPEC-086)', () => {
    let service: TagService;
    let tagModelMock: TagModel;

    beforeEach(() => {
        resetMocks();
        tagModelMock = createTypedModelMock(TagModel, [
            'create',
            'findById',
            'findByType',
            'update',
            'hardDelete'
        ]);
        service = new TagService({ logger: mockLogger }, tagModelMock, new REntityTagModel());
    });

    it('calls scheduleRevalidation with entityType "tag" after _afterCreate', async () => {
        // Arrange — SYSTEM tag, no slug (D-002), uses TAG_SYSTEM_CREATE
        const actor = createActor({ permissions: [PermissionEnum.TAG_SYSTEM_CREATE] });
        const mockTag = TagFactoryBuilder.create({ name: 'Test Tag' });
        asMock(tagModelMock.findByType).mockResolvedValue([]); // no collision
        asMock(tagModelMock.create).mockResolvedValue(mockTag);

        // Act
        const result = await service.create(actor, {
            name: mockTag.name,
            type: mockTag.type,
            color: mockTag.color,
            lifecycleState: mockTag.lifecycleState,
            ownerId: null
        });

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'tag' })
        );
    });

    it('calls scheduleRevalidation with entityType "tag" after _afterUpdate', async () => {
        // Arrange — SYSTEM tag update uses TAG_SYSTEM_UPDATE
        const actor = createActor({ permissions: [PermissionEnum.TAG_SYSTEM_UPDATE] });
        const mockTag = TagFactoryBuilder.create({ deletedAt: undefined });
        const updated = { ...mockTag, name: 'Updated Tag' };
        asMock(tagModelMock.findById).mockResolvedValue(mockTag);
        asMock(tagModelMock.findByType).mockResolvedValue([]); // no collision
        asMock(tagModelMock.update).mockResolvedValue(updated);

        // Act
        const result = await service.update(actor, mockTag.id, { name: 'Updated Tag' });

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'tag' })
        );
    });

    it('calls scheduleRevalidation with entityType "tag" after _afterHardDelete', async () => {
        // Arrange — SYSTEM tag hard delete uses TAG_SYSTEM_DELETE (D-011: hard delete only)
        const actor = createActor({ permissions: [PermissionEnum.TAG_SYSTEM_DELETE] });
        const mockTag = TagFactoryBuilder.create({ deletedAt: undefined });
        asMock(tagModelMock.findById).mockResolvedValue(mockTag);
        asMock(tagModelMock.hardDelete).mockResolvedValue(1);

        // Act
        const result = await service.hardDelete(actor, mockTag.id);

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'tag' })
        );
    });

    it('does NOT throw when getRevalidationService() returns undefined (optional chaining)', async () => {
        // Arrange
        asMock(getRevalidationService).mockReturnValue(undefined);
        const actor = createActor({ permissions: [PermissionEnum.TAG_SYSTEM_UPDATE] });
        const mockTag = TagFactoryBuilder.create({ deletedAt: undefined });
        const updated = { ...mockTag, name: 'Safe Update' };
        asMock(tagModelMock.findById).mockResolvedValue(mockTag);
        asMock(tagModelMock.findByType).mockResolvedValue([]);
        asMock(tagModelMock.update).mockResolvedValue(updated);

        // Act & Assert
        const result = await service.update(actor, mockTag.id, { name: 'Safe Update' });
        expect(result.error).toBeUndefined();
        expect(mockScheduleRevalidation).not.toHaveBeenCalled();
    });
});
