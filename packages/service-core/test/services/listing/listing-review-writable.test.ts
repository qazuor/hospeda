/**
 * Unit tests for the review writable check (HOS-3116, error-contract step 5).
 */
import { PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { loadWritableListing } from '../../../src/services/listing/listing-review-writable';
import type { Actor } from '../../../src/types';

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
