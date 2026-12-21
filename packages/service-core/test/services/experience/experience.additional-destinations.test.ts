/**
 * HOS-2640: validation and persistence helpers of an experience's additional destinations.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const model = vi.hoisted(() => ({
    findCityDestinationIds: vi.fn(),
    replaceAdditional: vi.fn(),
    findAdditionalByExperienceIds: vi.fn()
}));

vi.mock('@repo/db', () => ({ experienceDestinationModel: model }));

import {
    assertAdditionalDestinations,
    loadAdditionalDestinations,
    syncAdditionalDestinations
} from '../../../src/services/experience/experience.additional-destinations';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('assertAdditionalDestinations', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        model.findCityDestinationIds.mockImplementation(
            async ({ destinationIds }: { destinationIds: string[] }) => destinationIds
        );
    });

    it('accepts up to 4 additional destinations (5 in total with the primary)', async () => {
        await expect(
            assertAdditionalDestinations({
                primaryDestinationId: id(0),
                ids: [id(1), id(2), id(3), id(4)]
            })
        ).resolves.toBeUndefined();
    });

    it('rejects a 5th additional destination (6 in total)', async () => {
        await expect(
            assertAdditionalDestinations({
                primaryDestinationId: id(0),
                ids: [id(1), id(2), id(3), id(4), id(5)]
            })
        ).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            message: expect.stringContaining('tooMany')
        });
    });

    it('rejects duplicated ids', async () => {
        await expect(
            assertAdditionalDestinations({ primaryDestinationId: id(0), ids: [id(1), id(1)] })
        ).rejects.toMatchObject({ code: ServiceErrorCode.VALIDATION_ERROR });
    });

    it('rejects the primary destination repeated as additional', async () => {
        await expect(
            assertAdditionalDestinations({ primaryDestinationId: id(0), ids: [id(1), id(0)] })
        ).rejects.toMatchObject({ code: ServiceErrorCode.VALIDATION_ERROR });
    });

    it('rejects a destination that is not a live CITY destination', async () => {
        model.findCityDestinationIds.mockResolvedValue([id(1)]);

        await expect(
            assertAdditionalDestinations({ primaryDestinationId: id(0), ids: [id(1), id(2)] })
        ).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            message: expect.stringContaining(id(2))
        });
    });

    it('accepts an empty list without touching the database', async () => {
        await expect(
            assertAdditionalDestinations({ primaryDestinationId: id(0), ids: [] })
        ).resolves.toBeUndefined();
        expect(model.findCityDestinationIds).toHaveBeenCalledTimes(1);
    });
});

describe('syncAdditionalDestinations', () => {
    beforeEach(() => vi.clearAllMocks());

    it('replaces the additional set inside the given transaction', async () => {
        const tx = {} as never;

        await syncAdditionalDestinations({ experienceId: id(9), ids: [id(1)], tx });

        expect(model.replaceAdditional).toHaveBeenCalledWith({
            experienceId: id(9),
            destinationIds: [id(1)],
            tx
        });
    });

    it('refuses to write without a transaction', async () => {
        await expect(
            syncAdditionalDestinations({ experienceId: id(9), ids: [], tx: undefined })
        ).rejects.toMatchObject({ code: ServiceErrorCode.INTERNAL_ERROR });
        expect(model.replaceAdditional).not.toHaveBeenCalled();
    });
});

describe('loadAdditionalDestinations', () => {
    it('returns the experience entry, or an empty list when it has none', async () => {
        model.findAdditionalByExperienceIds.mockResolvedValueOnce(
            new Map([[id(9), [{ id: id(1), name: 'Colón', slug: 'colon' }]]])
        );
        expect(await loadAdditionalDestinations(id(9))).toEqual([
            { id: id(1), name: 'Colón', slug: 'colon' }
        ]);

        model.findAdditionalByExperienceIds.mockResolvedValueOnce(new Map());
        expect(await loadAdditionalDestinations(id(8))).toEqual([]);
    });
});
