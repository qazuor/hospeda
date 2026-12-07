import { PublicationStatusEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { resolveListingHubPublishOffer } from '@/lib/listing/listing-hub-publish-offer';
import { UNKNOWN_PUBLISH_AFFORDANCE } from '@/lib/publish/subscribe-button';

const AFFORDANCE = UNKNOWN_PUBLISH_AFFORDANCE;

describe('resolveListingHubPublishOffer (HOS-2919)', () => {
    it('offers Publish for a complete draft and reads the affordance once', async () => {
        const readAffordance = vi.fn().mockResolvedValue(AFFORDANCE);

        const offer = await resolveListingHubPublishOffer({
            publicationStatus: PublicationStatusEnum.DRAFT,
            viewerOwnsListing: true,
            missingSections: [],
            readAffordance
        });

        expect(offer).toEqual({ kind: 'publish', affordance: AFFORDANCE });
        expect(readAffordance).toHaveBeenCalledTimes(1);
    });

    it('offers nothing for an incomplete draft and skips the server read', async () => {
        const readAffordance = vi.fn().mockResolvedValue(AFFORDANCE);

        const offer = await resolveListingHubPublishOffer({
            publicationStatus: PublicationStatusEnum.DRAFT,
            viewerOwnsListing: true,
            missingSections: ['basicInfo'],
            readAffordance
        });

        expect(offer).toEqual({ kind: 'none' });
        expect(readAffordance).not.toHaveBeenCalled();
    });

    it('offers nothing for a published listing', async () => {
        const readAffordance = vi.fn().mockResolvedValue(AFFORDANCE);

        const offer = await resolveListingHubPublishOffer({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            viewerOwnsListing: true,
            missingSections: [],
            readAffordance
        });

        expect(offer).toEqual({ kind: 'none' });
        expect(readAffordance).not.toHaveBeenCalled();
    });

    it('offers Republish for a listing taken down for billing', async () => {
        const offer = await resolveListingHubPublishOffer({
            publicationStatus: PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
            viewerOwnsListing: true,
            missingSections: ['basicInfo'],
            readAffordance: async () => AFFORDANCE
        });

        expect(offer).toEqual({ kind: 'republish', affordance: AFFORDANCE });
    });

    it('offers nothing to a viewer who does not own the listing (staff) and skips the read', async () => {
        const readAffordance = vi.fn().mockResolvedValue(AFFORDANCE);

        for (const publicationStatus of [
            PublicationStatusEnum.DRAFT,
            PublicationStatusEnum.UNPUBLISHED_BY_BILLING
        ]) {
            const offer = await resolveListingHubPublishOffer({
                publicationStatus,
                viewerOwnsListing: false,
                missingSections: [],
                readAffordance
            });
            expect(offer).toEqual({ kind: 'none' });
        }
        expect(readAffordance).not.toHaveBeenCalled();
    });
});
