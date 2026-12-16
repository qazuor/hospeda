import type { AccommodationModel } from '@repo/db';
import {
    AccommodationTypeEnum,
    AccommodationUpdateInputSchema,
    DestinationTypeEnum,
    PublicationStatusEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

// HOS-1499: every listing write now runs in a transaction and records the
// owner act; neither has a database here.
vi.mock('../../../src/utils/transaction', async () => {
    const doubles = await import('../../helpers/owner-act-doubles');
    return { withServiceTransaction: vi.fn(doubles.fakeWithServiceTransaction) };
});
const lockedPolicies = vi.hoisted(() => ({
    readForUpdate: vi.fn().mockResolvedValue({ found: false, policies: null })
}));
vi.mock('@repo/db', async (importOriginal) => {
    const doubles = await import('../../helpers/owner-act-doubles');
    return {
        ...(await importOriginal<object>()),
        domainEventModel: doubles.domainEventModelDouble,
        listingPoliciesModel: lockedPolicies
    };
});

import type { z } from 'zod';
import { ZodError } from 'zod';
import * as helpers from '../../../src/services/accommodation/accommodation.helpers';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import {
    createMockAccommodation,
    createNewAccommodationInput
} from '../../factories/accommodationFactory';
import { createActor, createAdminActor } from '../../factories/actorFactory';
import { createMockBaseModel } from '../../factories/baseServiceFactory';
import { FAKE_SERVICE_TX } from '../../helpers/owner-act-doubles';
import { type SlugHistoryStub, stubSlugHistory } from '../../helpers/slug-history-doubles';
import { createLoggerMock } from '../../utils/modelMockFactory';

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

// Mocks
const mockLogger = createLoggerMock();

beforeEach(() => {
    vi.spyOn(helpers, 'generateSlug').mockResolvedValue('mock-slug');
    // Mock safeParseAsync for validation
    vi.spyOn(AccommodationUpdateInputSchema, 'safeParseAsync').mockImplementation(
        async (input: unknown) => {
            const typedInput = input as z.infer<typeof AccommodationUpdateInputSchema>;
            if (typedInput && Object.hasOwn(typedInput, 'name') && typedInput.name === undefined) {
                return {
                    success: false,
                    error: new ZodError([
                        {
                            code: 'custom',
                            message: 'Invalid input',
                            path: ['name']
                        }
                    ])
                } as z.ZodSafeParseError<z.infer<typeof AccommodationUpdateInputSchema>>;
            }
            return { success: true, data: typedInput } as z.ZodSafeParseSuccess<
                z.infer<typeof AccommodationUpdateInputSchema>
            >;
        }
    );
});

describe('AccommodationService.update', () => {
    let service: AccommodationService;
    let model: ReturnType<typeof createMockBaseModel>;
    let slugHistory: SlugHistoryStub;
    beforeEach(() => {
        model = createMockBaseModel();
        service = new AccommodationService({ logger: mockLogger }, model as AccommodationModel);
        // SPEC-095: stub the private destination model so _assertDestinationIsCity
        // resolves a CITY destination without hitting the real DB.
        // @ts-expect-error: override for test
        service._destinationModel = {
            findById: vi.fn().mockResolvedValue({ destinationType: DestinationTypeEnum.CITY })
        };
        vi.clearAllMocks();
        // HOS-3080: a slug-changing update records the retired slug; no DB here.
        slugHistory = stubSlugHistory({ service });
    });

    it('should update an accommodation when permissions and input are valid', async () => {
        // Arrange
        const actor = createAdminActor();
        const id = 'mock-id';
        const existing = { ...createNewAccommodationInput(), id };
        const updateInput = { name: 'Updated Name' };
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({ ...existing, ...updateInput });
        // Act
        const result = await service.update(actor, id, updateInput);
        // Assert
        expect(result.data).toBeDefined();
        expect(result.data?.name).toBe('Updated Name');
        expect(result.error).toBeUndefined();
        expect(model.findById).toHaveBeenCalledWith(id, FAKE_SERVICE_TX);
        expect(model.update).toHaveBeenCalled();
    });

    it('HOS-2060: merges a policies patch over the row-locked stored rules, not the stale pre-read', async () => {
        // Arrange: the unlocked pre-read is stale; another page committed
        // minNights in between, and the locked read inside the update tx sees it.
        const actor = createAdminActor();
        const id = 'policies-merge-id';
        const existing = createMockAccommodation({ id, policies: { paymentMethods: ['cash'] } });
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue(existing);
        lockedPolicies.readForUpdate.mockResolvedValueOnce({
            found: true,
            policies: { paymentMethods: ['cash'], minNights: 2, smokingAllowed: 'no' }
        });

        // Act
        const result = await service.update(actor, id, {
            policies: { pets: { admission: 'yes' }, smokingAllowed: null }
        });

        // Assert
        expect(result.error).toBeUndefined();
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.objectContaining({
                policies: { paymentMethods: ['cash'], minNights: 2, pets: { admission: 'yes' } }
            }),
            FAKE_SERVICE_TX
        );
        expect(lockedPolicies.readForUpdate).toHaveBeenCalledWith({
            tx: FAKE_SERVICE_TX,
            vertical: 'accommodation',
            listingId: id
        });
    });

    it('HOS-2060: takes no row lock when the body does not send policies', async () => {
        // Arrange
        const actor = createAdminActor();
        const id = 'no-policies-id';
        const existing = createMockAccommodation({ id });
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue(existing);
        lockedPolicies.readForUpdate.mockClear();

        // Act
        await service.update(actor, id, { name: 'Otro nombre' });

        // Assert
        expect(lockedPolicies.readForUpdate).not.toHaveBeenCalled();
    });

    it('HOS-2060: refuses a policies patch whose merged result is invalid', async () => {
        // Arrange
        const actor = createAdminActor();
        const id = 'policies-invalid-id';
        const existing = createMockAccommodation({
            id,
            policies: { paymentMethods: ['cash'], minNights: 1, maxNights: 5 }
        });
        (model.findById as Mock).mockResolvedValue(existing);

        // Act
        const result = await service.update(actor, id, { policies: { minNights: 9 } });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(model.update).not.toHaveBeenCalled();
    });

    it('regenerates the slug when an unpublished accommodation is renamed', async () => {
        const actor = createAdminActor();
        const id = 'draft-accommodation-id';
        const existing = createMockAccommodation({
            id,
            name: 'Nombre original',
            slug: 'house-nombre-original',
            type: AccommodationTypeEnum.HOUSE,
            publicationStatus: PublicationStatusEnum.DRAFT
        });
        const updateInput = { name: 'Nombre nuevo' };

        vi.spyOn(helpers, 'generateSlug').mockResolvedValueOnce('house-nombre-nuevo');
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({
            ...existing,
            ...updateInput,
            slug: 'house-nombre-nuevo'
        });

        const result = await service.update(actor, id, updateInput);

        expect(result.error).toBeUndefined();
        expect(helpers.generateSlug).toHaveBeenCalledWith(
            AccommodationTypeEnum.HOUSE,
            'Nombre nuevo',
            id
        );
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.objectContaining({ name: 'Nombre nuevo', slug: 'house-nombre-nuevo' }),
            FAKE_SERVICE_TX
        );
    });

    it('records the retired slug in the update transaction when the slug changes (HOS-3080)', async () => {
        // Arrange
        const actor = createAdminActor();
        const id = 'renamed-accommodation-id';
        const existing = createMockAccommodation({
            id,
            name: 'Nombre original',
            slug: 'house-nombre-original',
            type: AccommodationTypeEnum.HOUSE,
            publicationStatus: PublicationStatusEnum.DRAFT
        });
        vi.spyOn(helpers, 'generateSlug').mockResolvedValueOnce('house-nombre-nuevo');
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({
            ...existing,
            name: 'Nombre nuevo',
            slug: 'house-nombre-nuevo'
        });

        // Act
        const result = await service.update(actor, id, { name: 'Nombre nuevo' });

        // Assert
        expect(result.error).toBeUndefined();
        expect(slugHistory.recordRetiredSlug).toHaveBeenCalledTimes(1);
        expect(slugHistory.recordRetiredSlug).toHaveBeenCalledWith({
            entityType: 'accommodation',
            entityId: id,
            oldSlug: 'house-nombre-original',
            tx: FAKE_SERVICE_TX
        });
        // The accommodation already writes inside its own transaction: no second one.
        expect(slugHistory.runSlugChangeInTransaction).not.toHaveBeenCalled();
    });

    it('does not record a retired slug when the update keeps the slug (HOS-3080)', async () => {
        // Arrange
        const actor = createAdminActor();
        const id = 'same-slug-accommodation-id';
        const existing = createMockAccommodation({
            id,
            slug: 'house-igual',
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({ ...existing, summary: 'Nuevo resumen' });

        // Act
        const result = await service.update(actor, id, { slug: 'house-igual' });

        // Assert
        expect(result.error).toBeUndefined();
        expect(slugHistory.recordRetiredSlug).not.toHaveBeenCalled();
    });

    it('does not regenerate the slug when a published accommodation is renamed', async () => {
        const actor = createAdminActor();
        const id = 'published-accommodation-id';
        const existing = createMockAccommodation({
            id,
            name: 'Publicado original',
            slug: 'house-publicado-original',
            type: AccommodationTypeEnum.HOUSE,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
        const updateInput = { name: 'Publicado renombrado' };

        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({
            ...existing,
            ...updateInput,
            slug: existing.slug
        });

        const result = await service.update(actor, id, updateInput);

        expect(result.error).toBeUndefined();
        expect(helpers.generateSlug).not.toHaveBeenCalled();
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.not.objectContaining({ slug: expect.anything() }),
            FAKE_SERVICE_TX
        );
    });

    it('regenerates the slug for a published accommodation only when explicitly requested', async () => {
        const actor = createAdminActor();
        const id = 'published-accommodation-opt-in-id';
        const existing = createMockAccommodation({
            id,
            name: 'Publicado original',
            slug: 'house-publicado-original',
            type: AccommodationTypeEnum.HOUSE,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
        const updateInput = {
            name: 'Publicado renombrado',
            refreshSlugFromName: true
        };

        vi.spyOn(helpers, 'generateSlug').mockResolvedValueOnce('house-publicado-renombrado');
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({
            ...existing,
            ...updateInput,
            slug: 'house-publicado-renombrado'
        });

        const result = await service.update(actor, id, updateInput);

        expect(result.error).toBeUndefined();
        expect(helpers.generateSlug).toHaveBeenCalledWith(
            AccommodationTypeEnum.HOUSE,
            'Publicado renombrado',
            id
        );
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.objectContaining({
                name: 'Publicado renombrado',
                slug: 'house-publicado-renombrado'
            }),
            FAKE_SERVICE_TX
        );
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.not.objectContaining({ refreshSlugFromName: true }),
            FAKE_SERVICE_TX
        );
    });

    // HOS-879: the slug is generated from `type` + `name`, so a type change is
    // just as capable of invalidating the current slug as a rename is. The
    // policy (DRAFT auto-regenerates, published needs the opt-in) applies
    // identically to a type-only change.

    it('regenerates the slug when an unpublished accommodation changes type only', async () => {
        const actor = createAdminActor();
        const id = 'draft-accommodation-type-change-id';
        const existing = createMockAccommodation({
            id,
            name: 'Nombre sin cambios',
            slug: 'countryhouse-nombre-sin-cambios',
            type: AccommodationTypeEnum.COUNTRY_HOUSE,
            publicationStatus: PublicationStatusEnum.DRAFT
        });
        const updateInput = { type: AccommodationTypeEnum.CABIN };

        vi.spyOn(helpers, 'generateSlug').mockResolvedValueOnce('cabin-nombre-sin-cambios');
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({
            ...existing,
            ...updateInput,
            slug: 'cabin-nombre-sin-cambios'
        });

        const result = await service.update(actor, id, updateInput);

        expect(result.error).toBeUndefined();
        // The name did not change, so the composed slug input must fall back
        // to the CURRENT name — not `undefined` (data.name is absent here).
        expect(helpers.generateSlug).toHaveBeenCalledWith(
            AccommodationTypeEnum.CABIN,
            'Nombre sin cambios',
            id
        );
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.objectContaining({ slug: 'cabin-nombre-sin-cambios' }),
            FAKE_SERVICE_TX
        );
    });

    it('does not regenerate the slug when a published accommodation changes type only, without opt-in', async () => {
        const actor = createAdminActor();
        const id = 'published-accommodation-type-change-id';
        const existing = createMockAccommodation({
            id,
            name: 'Nombre sin cambios',
            slug: 'countryhouse-nombre-sin-cambios',
            type: AccommodationTypeEnum.COUNTRY_HOUSE,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
        const updateInput = { type: AccommodationTypeEnum.CABIN };

        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({
            ...existing,
            ...updateInput,
            slug: existing.slug
        });

        const result = await service.update(actor, id, updateInput);

        expect(result.error).toBeUndefined();
        expect(helpers.generateSlug).not.toHaveBeenCalled();
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.not.objectContaining({ slug: expect.anything() }),
            FAKE_SERVICE_TX
        );
    });

    it('regenerates the slug for a published accommodation type change only when explicitly requested', async () => {
        const actor = createAdminActor();
        const id = 'published-accommodation-type-change-opt-in-id';
        const existing = createMockAccommodation({
            id,
            name: 'Nombre sin cambios',
            slug: 'countryhouse-nombre-sin-cambios',
            type: AccommodationTypeEnum.COUNTRY_HOUSE,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
        const updateInput = {
            type: AccommodationTypeEnum.CABIN,
            refreshSlugFromName: true
        };

        vi.spyOn(helpers, 'generateSlug').mockResolvedValueOnce('cabin-nombre-sin-cambios');
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({
            ...existing,
            ...updateInput,
            slug: 'cabin-nombre-sin-cambios'
        });

        const result = await service.update(actor, id, updateInput);

        expect(result.error).toBeUndefined();
        expect(helpers.generateSlug).toHaveBeenCalledWith(
            AccommodationTypeEnum.CABIN,
            'Nombre sin cambios',
            id
        );
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.objectContaining({ slug: 'cabin-nombre-sin-cambios' }),
            FAKE_SERVICE_TX
        );
    });

    it('does not regenerate the slug when neither name nor type change', async () => {
        const actor = createAdminActor();
        const id = 'no-change-accommodation-id';
        const existing = createMockAccommodation({
            id,
            name: 'Nombre sin cambios',
            slug: 'cabin-nombre-sin-cambios',
            type: AccommodationTypeEnum.CABIN,
            publicationStatus: PublicationStatusEnum.DRAFT
        });
        const updateInput = { type: AccommodationTypeEnum.CABIN };

        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockResolvedValue({ ...existing, ...updateInput });

        const result = await service.update(actor, id, updateInput);

        expect(result.error).toBeUndefined();
        expect(helpers.generateSlug).not.toHaveBeenCalled();
        expect(model.update).toHaveBeenCalledWith(
            { id },
            expect.not.objectContaining({ slug: expect.anything() }),
            FAKE_SERVICE_TX
        );
    });

    it('should return FORBIDDEN if actor lacks permission', async () => {
        // Arrange
        const actor = createActor({ permissions: [] });
        const id = 'mock-id';
        const existing = { ...createNewAccommodationInput(), id };
        (model.findById as Mock).mockResolvedValue(existing);
        // Act
        const result = await service.update(actor, id, { name: 'Updated Name' });
        // Assert
        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(result.data).toBeUndefined();
    });

    it('should return VALIDATION_ERROR for invalid input', async () => {
        // Arrange
        const actor = createAdminActor();
        const id = 'mock-id';
        const updateInput = { name: 'a' }; // Too short name should fail validation (min 3 chars)
        const existing = { ...createNewAccommodationInput(), id };
        (model.findById as Mock).mockResolvedValue(existing);

        // Restore original safeParseAsync for this test to use real validation
        vi.restoreAllMocks();
        vi.spyOn(helpers, 'generateSlug').mockResolvedValue('mock-slug');

        // Act - Send invalid data that should fail validation
        const result = await service.update(actor, id, updateInput);

        // Assert
        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.data).toBeUndefined();
    });

    it('should return NOT_FOUND if accommodation does not exist', async () => {
        // Arrange
        const actor = createAdminActor();
        const id = 'not-found-id';
        (model.findById as Mock).mockResolvedValue(null);
        // Act
        const result = await service.update(actor, id, { name: 'Updated Name' });
        // Assert
        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(result.data).toBeUndefined();
    });

    it('should return INTERNAL_ERROR if model throws', async () => {
        // Arrange
        const actor = createAdminActor();
        const id = 'mock-id';
        const existing = { ...createNewAccommodationInput(), id };
        (model.findById as Mock).mockResolvedValue(existing);
        (model.update as Mock).mockRejectedValue(new Error('DB error'));
        // Act
        const result = await service.update(actor, id, { name: 'Updated Name' });
        // Assert
        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(result.data).toBeUndefined();
    });

    // SPEC-095: destinationType=CITY enforcement on update
    it('should return VALIDATION_ERROR when changing destinationId to a non-CITY destination', async () => {
        const actor = createAdminActor();
        const id = 'mock-id';
        const existing = { ...createNewAccommodationInput(), id };
        (model.findById as Mock).mockResolvedValue(existing);
        // @ts-expect-error: override for test
        service._destinationModel = {
            findById: vi.fn().mockResolvedValue({ destinationType: DestinationTypeEnum.PROVINCE })
        };
        const result = await service.update(actor, id, {
            destinationId: '11111111-1111-4111-8111-111111111111'
        });
        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.message).toMatch(/CITY/);
        expect(model.update).not.toHaveBeenCalled();
    });
});
