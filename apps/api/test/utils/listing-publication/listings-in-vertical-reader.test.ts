/** HOS-3602: the agreement check's listing reader is one call to the listing model. */
import { describe, expect, it, vi } from 'vitest';

const { findListingIdsInVertical } = vi.hoisted(() => ({ findListingIdsInVertical: vi.fn() }));

vi.mock('@repo/db', () => ({ listingContractModel: { findListingIdsInVertical } }));

import { readListingsInVertical } from '../../../src/utils/listing-publication/listings-in-vertical-reader';

describe('readListingsInVertical', () => {
    it('asks the model once for every id of the vertical', async () => {
        const input = { vertical: 'venue', listingIds: ['listing-a', 'listing-b'] } as const;
        findListingIdsInVertical.mockResolvedValue(['listing-b']);

        await expect(readListingsInVertical(input)).resolves.toEqual(['listing-b']);

        expect(findListingIdsInVertical).toHaveBeenCalledExactlyOnceWith(input);
    });
});
