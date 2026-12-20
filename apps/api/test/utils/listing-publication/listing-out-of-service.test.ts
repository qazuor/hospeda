/**
 * HOS-2669 (D12): which listing states end the per-listing add-ons of a listing. Archived (any
 * path), unpublished by billing, purged and deleted end them; a published or draft listing does
 * not, and the answer is read every time so a restored listing takes the scheduled end back.
 */
import { PublicationStatusEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ findListingsById: vi.fn() }));
vi.mock('@repo/db', () => ({ listingContractModel: { findListingsById: mocks.findListingsById } }));

import { listingOutOfService } from '../../../src/utils/listing-publication/listing-out-of-service';

const LISTING = '11111111-1111-4111-8111-111111111111';
const rowOf = (publicationStatus: string) => [
    { vertical: 'accommodation', ownerId: 'owner', publicationStatus }
];

beforeEach(() => mocks.findListingsById.mockReset());

describe('listingOutOfService', () => {
    it.each([
        PublicationStatusEnum.ARCHIVED,
        PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
        PublicationStatusEnum.PURGED
    ])('is out of service when the listing is %s', async (status) => {
        mocks.findListingsById.mockResolvedValue(rowOf(status));
        expect(await listingOutOfService({ listingId: LISTING })).toEqual({ outOfService: true });
    });

    it('is out of service when the listing no longer exists', async () => {
        mocks.findListingsById.mockResolvedValue([]);
        expect(await listingOutOfService({ listingId: LISTING })).toEqual({ outOfService: true });
    });

    it.each([
        PublicationStatusEnum.PUBLISHED,
        PublicationStatusEnum.DRAFT,
        PublicationStatusEnum.MODERATED
    ])('is in service when the listing is %s', async (status) => {
        mocks.findListingsById.mockResolvedValue(rowOf(status));
        expect(await listingOutOfService({ listingId: LISTING })).toEqual({ outOfService: false });
    });

    it('reads the listing on every call, so a restored listing is seen at once', async () => {
        mocks.findListingsById
            .mockResolvedValueOnce(rowOf(PublicationStatusEnum.ARCHIVED))
            .mockResolvedValueOnce(rowOf(PublicationStatusEnum.PUBLISHED));
        expect((await listingOutOfService({ listingId: LISTING })).outOfService).toBe(true);
        expect((await listingOutOfService({ listingId: LISTING })).outOfService).toBe(false);
    });
});
