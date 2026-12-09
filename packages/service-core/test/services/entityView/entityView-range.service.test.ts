/**
 * @file entityView-range.service.test.ts
 *
 * Unit tests for {@link EntityViewService.getStatsForOwnListingsInRange}
 * (HOS-2371): ownership as the gate, the accommodation permission, the
 * retention rejection, the Argentina-calendar bounds handed to the model and
 * zero normalization. All DB models are mocked.
 */

import { AccommodationModel, EntityViewModel, ExperienceModel, VenueModel } from '@repo/db';
import { EntityTypeEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityViewService } from '../../../src/services/entityView/entityView.service.js';
import { createActor } from '../../factories/actorFactory.js';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory.js';
import { asMock } from '../../utils/test-utils.js';

const UUID_OWNER = '11111111-1111-4111-8111-111111111111';
const LISTING_A = '22222222-2222-4222-8222-222222222222';
const LISTING_B = '33333333-3333-4333-8333-333333333333';

const venueOwner = createActor({ id: UUID_OWNER, roles: [RoleEnum.USER], permissions: [] });
const accommodationOwner = createActor({
    id: UUID_OWNER,
    roles: [RoleEnum.USER],
    permissions: [PermissionEnum.ACCOMMODATION_VIEW_OWN]
});

describe('EntityViewService.getStatsForOwnListingsInRange (HOS-2371)', () => {
    let service: EntityViewService;
    let modelMock: EntityViewModel;
    let accommodationModelMock: AccommodationModel;
    let venueModelMock: VenueModel;
    let experienceModelMock: ExperienceModel;

    beforeEach(() => {
        modelMock = createTypedModelMock(EntityViewModel, ['getStatsForEntitiesInRange']);
        accommodationModelMock = createTypedModelMock(AccommodationModel, ['findIdsByOwnerId']);
        venueModelMock = createTypedModelMock(VenueModel, ['findIdsByOwnerId']);
        experienceModelMock = createTypedModelMock(ExperienceModel, ['findIdsByOwnerId']);
        service = new EntityViewService(
            { logger: createLoggerMock() },
            modelMock,
            accommodationModelMock,
            venueModelMock,
            experienceModelMock
        );
        // Local today is 2026-12-08 in Argentina.
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-08T15:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
    });

    it('hands the model the local-midnight bounds, end exclusive, and zero-fills', async () => {
        // Arrange
        asMock(venueModelMock.findIdsByOwnerId).mockResolvedValue([LISTING_A, LISTING_B]);
        asMock(modelMock.getStatsForEntitiesInRange).mockResolvedValue([
            { entityId: LISTING_A, unique: 2, total: 5 }
        ]);

        // Act
        const result = await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.VENUE,
            from: '2026-11-24',
            to: '2026-12-08'
        });

        // Assert
        expect(result.data).toEqual([
            { entityId: LISTING_A, unique: 2, total: 5 },
            { entityId: LISTING_B, unique: 0, total: 0 }
        ]);
        expect(modelMock.getStatsForEntitiesInRange).toHaveBeenCalledWith({
            entityType: EntityTypeEnum.VENUE,
            entityIds: [LISTING_A, LISTING_B],
            from: new Date('2026-11-24T03:00:00.000Z'),
            toExclusive: new Date('2026-12-09T03:00:00.000Z')
        });
    });

    it('crosses a year end when computing the exclusive bound', async () => {
        // Arrange
        vi.setSystemTime(new Date('2027-01-05T15:00:00.000Z'));
        asMock(experienceModelMock.findIdsByOwnerId).mockResolvedValue([LISTING_A]);
        asMock(modelMock.getStatsForEntitiesInRange).mockResolvedValue([]);

        // Act
        await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.EXPERIENCE,
            from: '2026-12-01',
            to: '2026-12-31'
        });

        // Assert
        expect(modelMock.getStatsForEntitiesInRange).toHaveBeenCalledWith(
            expect.objectContaining({ toExclusive: new Date('2027-01-01T03:00:00.000Z') })
        );
    });

    it('requires ACCOMMODATION_VIEW_OWN for accommodations', async () => {
        // Act
        const result = await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.ACCOMMODATION,
            from: '2026-12-01',
            to: '2026-12-08'
        });

        // Assert
        expect(result.error?.code).toBe('FORBIDDEN');
        expect(accommodationModelMock.findIdsByOwnerId).not.toHaveBeenCalled();
    });

    it('reads accommodations when the permission is held', async () => {
        // Arrange
        asMock(accommodationModelMock.findIdsByOwnerId).mockResolvedValue([LISTING_A]);
        asMock(modelMock.getStatsForEntitiesInRange).mockResolvedValue([
            { entityId: LISTING_A, unique: 1, total: 1 }
        ]);

        // Act
        const result = await service.getStatsForOwnListingsInRange({
            actor: accommodationOwner,
            entityType: EntityTypeEnum.ACCOMMODATION,
            from: '2026-12-01',
            to: '2026-12-08'
        });

        // Assert
        expect(result.data).toEqual([{ entityId: LISTING_A, unique: 1, total: 1 }]);
    });

    it('answers an empty list without reading views when the actor owns nothing', async () => {
        // Arrange
        asMock(venueModelMock.findIdsByOwnerId).mockResolvedValue([]);

        // Act
        const result = await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.VENUE,
            from: '2026-12-01',
            to: '2026-12-08'
        });

        // Assert
        expect(result.data).toEqual([]);
        expect(modelMock.getStatsForEntitiesInRange).not.toHaveBeenCalled();
    });

    it('rejects a range that starts before the retention, naming the oldest day', async () => {
        // Arrange: today 2026-12-08, retention 120 => oldest day is 2026-08-11.

        // Act
        const result = await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.VENUE,
            from: '2026-08-10',
            to: '2026-12-08'
        });

        // Assert
        expect(result.error?.code).toBe('VALIDATION_ERROR');
        expect(result.error?.message).toContain('2026-08-11');
        expect(modelMock.getStatsForEntitiesInRange).not.toHaveBeenCalled();
    });

    it('accepts a range that starts exactly on the oldest retained day', async () => {
        // Arrange
        asMock(venueModelMock.findIdsByOwnerId).mockResolvedValue([LISTING_A]);
        asMock(modelMock.getStatsForEntitiesInRange).mockResolvedValue([]);

        // Act
        const result = await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.VENUE,
            from: '2026-08-11',
            to: '2026-12-08'
        });

        // Assert
        expect(result.error).toBeUndefined();
    });

    it('measures the retention from the `now` it is given, not the system clock', async () => {
        // Arrange: the system clock says 2026-12-08 (oldest kept day 2026-08-11), but the
        // caller resolved its range at 2027-03-01 (oldest kept day 2026-11-02).
        asMock(venueModelMock.findIdsByOwnerId).mockResolvedValue([LISTING_A]);
        asMock(modelMock.getStatsForEntitiesInRange).mockResolvedValue([]);

        // Act
        const result = await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.VENUE,
            from: '2026-10-01',
            to: '2026-10-31',
            now: new Date('2027-03-01T15:00:00.000Z')
        });

        // Assert
        expect(result.error?.code).toBe('VALIDATION_ERROR');
        expect(result.error?.message).toContain('2026-11-02');
    });

    it('rejects an inverted range and malformed dates', async () => {
        // Act
        const inverted = await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.VENUE,
            from: '2026-12-08',
            to: '2026-12-01'
        });
        const malformed = await service.getStatsForOwnListingsInRange({
            actor: venueOwner,
            entityType: EntityTypeEnum.VENUE,
            from: '2026-12',
            to: '2026-12-01'
        });

        // Assert
        expect(inverted.error?.code).toBe('VALIDATION_ERROR');
        expect(malformed.error?.code).toBe('VALIDATION_ERROR');
    });
});
