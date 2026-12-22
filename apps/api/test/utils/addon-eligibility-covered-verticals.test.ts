import { beforeEach, describe, expect, it, vi } from 'vitest';

const { coverage } = vi.hoisted(() => ({ coverage: vi.fn() }));
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ billing: { coverage } })
}));
vi.mock('@repo/db', () => ({}));
vi.mock('@repo/verticals', () => ({}));

import { readOwnerCoveredVerticals } from '../../src/utils/addon-eligibility';

const userId = '123e4567-e89b-42d3-a456-426614174000';

describe('readOwnerCoveredVerticals (HOS-3208)', () => {
    beforeEach(() => {
        coverage.mockReset();
    });

    it.each([
        ['a paying plan', true],
        ['a grace period or scheduled cancellation', true],
        ['a Hospeda trial', true],
        ['a live permanent grant', true]
    ])('keeps a vertical the platform reports covered through %s', async (_label, covered) => {
        coverage.mockImplementation(async ({ vertical }: { vertical: string }) => ({
            covered: vertical === 'experience' ? covered : false,
            sources: []
        }));

        const result = await readOwnerCoveredVerticals({
            userId,
            verticals: ['accommodation', 'venue', 'experience']
        });

        expect(result).toEqual(['experience']);
    });

    it('returns the covered verticals in the order asked, across several', async () => {
        coverage.mockImplementation(async ({ vertical }: { vertical: string }) => ({
            covered: vertical !== 'accommodation',
            sources: []
        }));

        expect(
            await readOwnerCoveredVerticals({
                userId,
                verticals: ['accommodation', 'venue', 'experience']
            })
        ).toEqual(['venue', 'experience']);
    });

    it('returns nothing for an uncovered owner and rejects when a read fails', async () => {
        coverage.mockResolvedValue({ covered: false, sources: [] });
        expect(await readOwnerCoveredVerticals({ userId, verticals: ['venue'] })).toEqual([]);
        coverage.mockRejectedValue(new Error('down'));
        await expect(readOwnerCoveredVerticals({ userId, verticals: ['venue'] })).rejects.toThrow();
    });
});
