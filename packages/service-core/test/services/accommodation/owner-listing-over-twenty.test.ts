/**
 * The owner's accommodation list is read whole (HOS-3969, AC-F1-9.18):
 * with 25 listings the answer carries 25, not the default page's 20.
 */

import type { AccommodationModel } from '@repo/db';
import { describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { createAccommodationWithMockIds } from '../../factories/accommodationFactory';
import { createActor } from '../../factories/actorFactory';
import { expectSuccess } from '../../helpers/assertions';
import {
    createLoggerMock,
    createModelMock,
    makeMediaModelStub
} from '../../utils/modelMockFactory';
import { asMock } from '../../utils/test-utils';

const mockLogger = createLoggerMock();
const OWNER_ID = '11111111-1111-4111-8111-111111111111';

function buildService() {
    const model = createModelMock();
    const service = new AccommodationService(
        { logger: mockLogger },
        model as unknown as AccommodationModel,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        makeMediaModelStub() as never
    );
    return { service, model };
}

describe('AccommodationService.getByOwner over twenty rows', () => {
    it('returns all 25 listings when the owner has 25', async () => {
        // Arrange
        const { service, model } = buildService();
        const listings = Array.from({ length: 25 }, (_, index) =>
            createAccommodationWithMockIds({ ownerId: OWNER_ID, name: `Listing ${index}` })
        );
        asMock(model.findAllRows).mockResolvedValue(listings);

        // Act
        const result = await service.getByOwner({ ownerId: OWNER_ID }, createActor({}));

        // Assert
        expectSuccess(result);
        expect(result.data?.accommodations).toHaveLength(25);
    });

    it('reads the owner set whole: bounded findAllRows, soft-deleted rows excluded', async () => {
        // Arrange
        const { service, model } = buildService();
        asMock(model.findAllRows).mockResolvedValue([]);

        // Act
        await service.getByOwner({ ownerId: OWNER_ID }, createActor({}));

        // Assert: not the paginated `findAll`, and the not-deleted condition is
        // explicit because `findAllRows` has no soft-delete default.
        expect(asMock(model.findAllRows)).toHaveBeenCalledTimes(1);
        expect(asMock(model.findAll)).not.toHaveBeenCalled();
        expect(asMock(model.findAllRows).mock.calls[0]?.[0]).toMatchObject({
            where: { ownerId: OWNER_ID, deletedAt: null },
            maxRows: 2000
        });
    });
});
