/**
 * Unit tests for the review writable check (HOS-3116, error-contract step 5).
 */
import { PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    assertListingWritable,
    loadWritableListing
} from '../../../src/services/listing/listing-review-writable';
import type { Actor } from '../../../src/types';

const readers = vi.hoisted(() => ({ venue: vi.fn(), experience: vi.fn() }));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        venueModel: { findById: readers.venue },
        experienceModel: { findById: readers.experience }
    };
});

const ACTOR = { id: 'a1111111-1111-4111-8111-111111111111', permissions: [] } as unknown as Actor;
const LISTING_ID = 'b2222222-2222-4222-8222-222222222222';

describe('loadWritableListing', () => {
    it('returns the row of a published listing', async () => {
        const row = {
            id: LISTING_ID,
            ownerId: 'c3333333-3333-4333-8333-333333333333',
            publicationStatus: PublicationStatusEnum.PUBLISHED
        };
        const model = { findById: vi.fn().mockResolvedValue(row) };

        const result = await loadWritableListing({
            model,
            id: LISTING_ID,
            actor: ACTOR,
            entityName: 'venue'
        });

        expect(result).toBe(row);
        expect(model.findById).toHaveBeenCalledWith(LISTING_ID, undefined);
    });

    it('throws NOT_FOUND for a missing listing', async () => {
        const model = { findById: vi.fn().mockResolvedValue(null) };

        await expect(
            loadWritableListing({ model, id: LISTING_ID, actor: ACTOR, entityName: 'venue' })
        ).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
    });
});

describe('assertListingWritable (real entrypoint, distinguishable readers)', () => {
    const published = {
        ownerId: 'c3333333-3333-4333-8333-333333333333',
        publicationStatus: PublicationStatusEnum.PUBLISHED
    };

    beforeEach(() => {
        readers.venue.mockReset();
        readers.experience.mockReset();
    });

    it.each([
        ['venue', 'experience'],
        ['experience', 'venue']
    ] as const)('queries only the %s model, with the listing id', async (vertical, other) => {
        readers[vertical].mockResolvedValue({ id: LISTING_ID, ...published });

        await expect(
            assertListingWritable({ vertical, actor: ACTOR, listingId: LISTING_ID })
        ).resolves.toBeUndefined();

        expect(readers[vertical]).toHaveBeenCalledTimes(1);
        expect(readers[vertical].mock.calls[0]?.[0]).toBe(LISTING_ID);
        expect(readers[other]).not.toHaveBeenCalled();
    });

    it.each([
        'venue',
        'experience'
    ] as const)('throws NOT_FOUND for a missing %s listing', async (vertical) => {
        readers[vertical].mockResolvedValue(null);

        await expect(
            assertListingWritable({ vertical, actor: ACTOR, listingId: LISTING_ID })
        ).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
    });

    it.each([
        'venue',
        'experience'
    ] as const)('throws NOT_FOUND for a %s listing hidden from the actor', async (vertical) => {
        readers[vertical].mockResolvedValue({
            id: LISTING_ID,
            ownerId: published.ownerId,
            publicationStatus: PublicationStatusEnum.DRAFT
        });

        await expect(
            assertListingWritable({ vertical, actor: ACTOR, listingId: LISTING_ID })
        ).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
    });
});
