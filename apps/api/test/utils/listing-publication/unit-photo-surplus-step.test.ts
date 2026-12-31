/**
 * When the step of the unit photo surplus reads the plan of the owner (HOS-55): only for a complex
 * or hotel, and it gives no cap without coverage. What it archives is in
 * `test/integration/billing/unit-photo-surplus.integration.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ archive: vi.fn(), coverage: vi.fn(), delta: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    archiveUnitPhotoSurplus: mocks.archive
}));
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        billing: { coverage: mocks.coverage },
        listingLimitDelta: mocks.delta
    })
}));
vi.mock('../../../src/utils/listing-access/bootstrap-coverage-reader', () => ({
    createBootstrapCoverageReader: () => ({})
}));

import { archiveOwnerUnitPhotoSurplus } from '../../../src/utils/listing-publication/unit-photo-surplus-step';

type ReadLimit = (input: { accommodationId: string }) => Promise<number>;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.archive.mockResolvedValue({ archived: 0 });
});

describe('archiveOwnerUnitPhotoSurplus', () => {
    it('reads nothing of the plan for an owner without complexes or hotels', async () => {
        await archiveOwnerUnitPhotoSurplus({ userId: 'u1' });

        expect(mocks.archive).toHaveBeenCalledExactlyOnceWith({
            ownerId: 'u1',
            readLimit: expect.any(Function)
        });
        expect(mocks.coverage).not.toHaveBeenCalled();
    });

    it('gives a cap of 0, which archives nothing, without coverage', async () => {
        mocks.coverage.mockResolvedValue({ covered: false });
        let limit: number | undefined;
        mocks.archive.mockImplementation(async ({ readLimit }: { readLimit: ReadLimit }) => {
            limit = await readLimit({ accommodationId: 'a1' });
            return { archived: 0 };
        });

        await archiveOwnerUnitPhotoSurplus({ userId: 'u1' });

        expect(limit).toBe(0);
        expect(mocks.delta).not.toHaveBeenCalled();
    });
});
