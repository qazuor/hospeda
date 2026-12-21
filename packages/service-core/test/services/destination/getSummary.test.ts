import { DestinationModel } from '@repo/db';
import type { GetDestinationSummaryInput } from '@repo/schemas';
import { RoleEnum, VisibilityEnum } from '@repo/schemas';
/**
 * @file getSummary.test.ts
 * @description Unit tests for DestinationService.getSummary. Covers success, not found, missing location, and internal error cases.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DestinationService } from '../../../src/services/destination/destination.service';
import type { ServiceLogger } from '../../../src/utils/service-logger';
import { DestinationFactoryBuilder } from '../../factories/destinationFactory';
import { getMockId } from '../../factories/utilsFactory';
import {
    expectInternalError,
    expectNotFoundError,
    expectSuccess,
    expectValidationError
} from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const asMock = <T>(fn: T) => fn as unknown as import('vitest').Mock;

describe('DestinationService.getSummary', () => {
    let service: DestinationService;
    let modelMock: DestinationModel;
    let loggerMock: ServiceLogger;

    beforeEach(() => {
        modelMock = createTypedModelMock(DestinationModel, [
            'findWithRelations',
            'findAllByAttractionId'
        ]);
        loggerMock = createLoggerMock();
        service = createServiceTestInstance(DestinationService, modelMock, loggerMock);
    });

    it('should return a summary DTO for a valid destination', async () => {
        // Arrange
        const destination = new DestinationFactoryBuilder()
            .with({
                averageRating: 4.5,
                visibility: VisibilityEnum.PUBLIC,
                location: {
                    state: 'Buenos Aires',
                    zipCode: 'C1000',
                    country: 'Argentina',
                    coordinates: { lat: '-34.6037', long: '-58.3816' }
                }
            })
            .build();
        asMock(modelMock.findById).mockResolvedValue(destination);
        const actor = { id: 'user-1', roles: [RoleEnum.ADMIN], permissions: [] };
        const params: GetDestinationSummaryInput = { destinationId: destination.id };

        // Act
        const result = await service.getSummary(actor, params);

        // Assert
        expectSuccess(result);
        expect(result.data?.summary).toEqual({
            id: destination.id,
            slug: destination.slug,
            name: destination.name,
            summary: destination.summary,
            media: destination.media,
            location: destination.location,
            isFeatured: destination.isFeatured,
            averageRating: destination.averageRating,
            reviewsCount: 0, // Service normalizes undefined to 0
            accommodationsCount: 0, // Service normalizes undefined to 0
            destinationType: destination.destinationType,
            level: destination.level,
            path: destination.path
        });
    });

    it('should return NOT_FOUND if destination does not exist', async () => {
        // Arrange
        asMock(modelMock.findById).mockResolvedValue(null);
        const actor = { id: 'user-1', roles: [RoleEnum.ADMIN], permissions: [] };
        const params: GetDestinationSummaryInput = {
            destinationId: getMockId('destination') as any
        };

        // Act
        const result = await service.getSummary(actor, params);

        // Assert
        expectNotFoundError(result);
    });

    it('should return NOT_FOUND if destination has no location', async () => {
        // Arrange
        const destination = new DestinationFactoryBuilder()
            .with({
                location: undefined,
                visibility: VisibilityEnum.PUBLIC
            })
            .build();
        asMock(modelMock.findById).mockResolvedValue(destination);
        const actor = { id: 'user-1', roles: [RoleEnum.ADMIN], permissions: [] };
        const params: GetDestinationSummaryInput = { destinationId: destination.id };

        // Act
        const result = await service.getSummary(actor, params);

        // Assert
        expectNotFoundError(result);
    });

    it('should return INTERNAL_ERROR if model throws', async () => {
        // Arrange
        asMock(modelMock.findById).mockRejectedValue(new Error('DB error'));
        const actor = { id: 'user-1', roles: [RoleEnum.ADMIN], permissions: [] };
        const params: GetDestinationSummaryInput = {
            destinationId: getMockId('destination') as any
        };

        // Act
        const result = await service.getSummary(actor, params);

        // Assert
        expectInternalError(result);
    });

    it('should return VALIDATION_ERROR for invalid input', async () => {
        // Arrange
        const actor = { id: 'user-1', roles: [RoleEnum.ADMIN], permissions: [] };
        const params = { destinationId: '' as any };

        // Act
        const result = await service.getSummary(actor, params);

        // Assert
        expectValidationError(result);
    });

    it('should return NOT_FOUND (never FORBIDDEN) if actor cannot view the destination (HOS-3169)', async () => {
        // Arrange
        const destination = new DestinationFactoryBuilder()
            .with({ visibility: VisibilityEnum.PRIVATE })
            .build();
        asMock(modelMock.findById).mockResolvedValue(destination);
        const actor = { id: 'user-1', roles: [RoleEnum.USER], permissions: [] };
        const params: GetDestinationSummaryInput = { destinationId: destination.id };

        // Act
        const result = await service.getSummary(actor, params);

        // Assert
        expectNotFoundError(result);
        // TODO [58db9346-15a4-4753-8b5f-2b09883d5cba]: If permission helper is mockable, add: expect(permissionHelpers.checkCanView).toHaveBeenCalledWith(input.actor, destination);
    });
});
