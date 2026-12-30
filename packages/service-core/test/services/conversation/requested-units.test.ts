/**
 * HOS-55 U9.8: which units an inquiry stores, and what it costs to find out.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { resolveRequestedUnits } from '../../../src/services/conversation/requested-units.js';

const LISTING = 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6';
const CORAL = 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5';
const JADE = 'c3d4e5f6-a7b8-4c9d-ae1f-a2b3c4d5e6f7';

const modelWith = (groups: ReadonlyArray<{ id: string; name: string }>) => ({
    findByAccommodation: vi.fn().mockResolvedValue(groups)
});
const model = () =>
    modelWith([
        { id: CORAL, name: 'Cabaña Coral' },
        { id: JADE, name: 'Cabaña Jade' }
    ]);

describe('resolveRequestedUnits', () => {
    it.each([
        ['absent', undefined],
        ['empty', []]
    ])('answers null without a query when the units are %s', async (_label, requestedUnits) => {
        const unitGroupModel = model();
        const result = await resolveRequestedUnits({
            requestedUnits,
            unitListingId: LISTING,
            unitGroupModel
        });
        expect(result).toBeNull();
        expect(unitGroupModel.findByAccommodation).not.toHaveBeenCalled();
    });

    it('copies the names of the listing, in the order asked', async () => {
        const unitGroupModel = model();
        const result = await resolveRequestedUnits({
            requestedUnits: [
                { unitGroupId: JADE, count: 1 },
                { unitGroupId: CORAL, count: 2 }
            ],
            unitListingId: LISTING,
            unitGroupModel
        });
        expect(result).toEqual([
            { unitGroupId: JADE, name: 'Cabaña Jade', count: 1 },
            { unitGroupId: CORAL, name: 'Cabaña Coral', count: 2 }
        ]);
        expect(unitGroupModel.findByAccommodation).toHaveBeenCalledWith({
            accommodationId: LISTING,
            tx: undefined
        });
    });

    it('adds up a repeated group, whatever the case of its id', async () => {
        const result = await resolveRequestedUnits({
            requestedUnits: [
                { unitGroupId: CORAL, count: 1 },
                { unitGroupId: JADE, count: 1 },
                { unitGroupId: CORAL.toUpperCase(), count: 2 }
            ],
            unitListingId: LISTING,
            unitGroupModel: model()
        });
        expect(result).toEqual([
            { unitGroupId: CORAL, name: 'Cabaña Coral', count: 3 },
            { unitGroupId: JADE, name: 'Cabaña Jade', count: 1 }
        ]);
    });

    it('refuses the whole inquiry when one group is not of the listing', async () => {
        await expect(
            resolveRequestedUnits({
                requestedUnits: [
                    { unitGroupId: CORAL, count: 1 },
                    { unitGroupId: JADE, count: 1 }
                ],
                unitListingId: LISTING,
                unitGroupModel: modelWith([{ id: CORAL, name: 'Cabaña Coral' }])
            })
        ).rejects.toMatchObject({ code: ServiceErrorCode.UNIT_GROUP_NOT_IN_LISTING });
    });

    it('refuses units on a listing without groups, without a query', async () => {
        const unitGroupModel = model();
        await expect(
            resolveRequestedUnits({
                requestedUnits: [{ unitGroupId: CORAL, count: 1 }],
                unitListingId: null,
                unitGroupModel
            })
        ).rejects.toMatchObject({ code: ServiceErrorCode.UNIT_GROUP_NOT_IN_LISTING });
        expect(unitGroupModel.findByAccommodation).not.toHaveBeenCalled();
    });
});
