/**
 * The public destination accommodations list is read whole (HOS-3969,
 * AC-F1-9.18): with 25 listings the answer carries 25, not the default
 * page's 20.
 */

import { AccommodationModel, DestinationModel } from '@repo/db';
import type { GetDestinationAccommodationsInput } from '@repo/schemas';
import { RoleEnum, VisibilityEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import { DestinationService } from '../../../src/services/destination/destination.service';
import type { ServiceLogger } from '../../../src/utils/service-logger';
import { AccommodationFactoryBuilder } from '../../factories/accommodationFactory';
import { DestinationFactoryBuilder } from '../../factories/destinationFactory';
import { expectSuccess } from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const asMock = <T>(fn: T) => fn as unknown as import('vitest').Mock;

describe('DestinationService.getAccommodations over twenty rows', () => {
    let service: DestinationService;
    let destinationModelMock: DestinationModel;
    let accommodationModelMock: AccommodationModel;
    let loggerMock: ServiceLogger;

    beforeEach(() => {
        destinationModelMock = createTypedModelMock(DestinationModel, []);
        accommodationModelMock = createTypedModelMock(AccommodationModel, []);
        loggerMock = createLoggerMock();
        service = createServiceTestInstance(DestinationService, destinationModelMock, loggerMock);
        (service as unknown as { accommodationModel: AccommodationModel }).accommodationModel =
            accommodationModelMock;
    });

    it('returns all 25 accommodations when the destination has 25', async () => {
        // Arrange
        const destination = new DestinationFactoryBuilder()
            .with({ visibility: VisibilityEnum.PUBLIC })
            .build();
        const accommodations = Array.from({ length: 25 }, (_, index) =>
            new AccommodationFactoryBuilder()
                .with({ destinationId: destination.id, name: `Listing ${index}` })
                .build()
        );
        asMock(destinationModelMock.findById).mockResolvedValue(destination);
        asMock(accommodationModelMock.findAllRows).mockResolvedValue(accommodations);

        const actor = { id: 'user-1', roles: [RoleEnum.ADMIN], permissions: [] };
        const params: GetDestinationAccommodationsInput = {
            destinationId: destination.id,
            page: 1,
            pageSize: 20
        };

        // Act
        const result = await service.getAccommodations(actor, params);

        // Assert
        expectSuccess(result);
        expect(result.data?.accommodations).toHaveLength(25);
    });

    it('reads the set whole with a high bound instead of the default page size', async () => {
        // Arrange
        const destination = new DestinationFactoryBuilder()
            .with({ visibility: VisibilityEnum.PUBLIC })
            .build();
        asMock(destinationModelMock.findById).mockResolvedValue(destination);
        asMock(accommodationModelMock.findAllRows).mockResolvedValue([]);

        const actor = { id: 'user-1', roles: [RoleEnum.ADMIN], permissions: [] };

        // Act
        await service.getAccommodations(actor, {
            destinationId: destination.id,
            page: 1,
            pageSize: 20
        });

        // Assert: the bounded read, not the paginated `findAll` that cut the
        // list at 20 rows.
        expect(asMock(accommodationModelMock.findAllRows)).toHaveBeenCalledTimes(1);
        expect(asMock(accommodationModelMock.findAllRows).mock.calls[0]?.[0]).toMatchObject({
            maxRows: 2000
        });
        expect(asMock(accommodationModelMock.findAll)).not.toHaveBeenCalled();
    });
});
