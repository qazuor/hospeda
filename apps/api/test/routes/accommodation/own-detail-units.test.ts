/**
 * The own detail of a complex or hotel says whether it has a unit ready to publish, by the same
 * rule the publish gate applies (HOS-55, U7.4). A common listing is answered as before.
 */
import type { Accommodation } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const findReady = vi.hoisted(() => vi.fn());

vi.mock('@repo/service-core', () => ({
    findAccommodationsWithReadyUnit: findReady,
    readAccommodationFamily: (row: { family?: string }) => row.family ?? 'SINGLE'
}));

vi.mock('../../../src/routes/accommodation/protected/units/unit-routes.shared', () => ({
    unitReadService: { list: vi.fn(async () => ({ unitNoun: 'CABIN', groups: [] })) },
    commonAreaService: { list: vi.fn(async () => ({ commonAreas: [] })) },
    toOwnerCommonArea: vi.fn(),
    toOwnerUnitGroupWithUnits: vi.fn(),
    unitResult: (value: unknown) => value
}));

const { readOwnDetailUnits } = await import(
    '../../../src/routes/accommodation/protected/units/own-detail-units'
);

const actor = { id: 'owner-1' } as Actor;
const listing = (family: string) => ({ id: 'acc-1', family }) as unknown as Accommodation;

beforeEach(() => {
    vi.clearAllMocks();
});

describe('readOwnDetailUnits hasReadyUnit', () => {
    it.each([
        ['COMPLEX', ['acc-1'], true],
        ['HOTEL', [], false]
    ])('answers the gate rule for a %s', async (family, ready, expected) => {
        findReady.mockResolvedValue(new Set(ready));

        const result = await readOwnDetailUnits({ actor, accommodation: listing(family) });

        expect(result.hasReadyUnit).toBe(expected);
        expect(findReady).toHaveBeenCalledWith({ accommodations: [listing(family)] });
    });

    it('adds nothing to a common listing and reads nothing', async () => {
        const result = await readOwnDetailUnits({ actor, accommodation: listing('SINGLE') });

        expect(result).toStrictEqual({
            family: 'SINGLE',
            unitNoun: null,
            unitGroups: [],
            commonAreas: []
        });
        expect(findReady).not.toHaveBeenCalled();
    });
});
