/**
 * A claimed draft refused because of an agreement waits; it is never settled as a failure
 * (HOS-4546, AC-18.8, AC-19.8).
 */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { publishClaimedListings } from '../../../src/services/account-claim/account-claim-publication';

const publish = vi.hoisted(() => vi.fn());
const accountClaimModel = vi.hoisted(() => ({
    listOwnedListings: vi.fn(),
    listListings: vi.fn(),
    settleListing: vi.fn()
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    accountClaimModel
}));
const persistClaimResumptions = vi.hoisted(() => vi.fn());
vi.mock('../../../src/services/account-claim/account-claim-disposition', () => ({
    persistClaimResumptions
}));
vi.mock('../../../src/services/listing-publication/listing-publication.service', () => ({
    ListingPublicationService: class {
        publish = publish;
    }
}));
vi.mock('../../../src/middlewares/active-user-lookup', () => ({
    findActiveUserForActor: async () => ({})
}));
vi.mock('../../../src/middlewares/actor', () => ({
    buildActorForUser: async () => ({ id: 'customer' })
}));

const listing = { vertical: 'venue', listingId: 'listing-1', id: 'claim-1', preparedById: null };

beforeEach(() => {
    vi.clearAllMocks();
    accountClaimModel.listOwnedListings.mockResolvedValue([
        { id: 'listing-1', slug: 'salon', name: 'Salón', publicationStatus: 'DRAFT' }
    ]);
    accountClaimModel.listListings.mockResolvedValue([listing]);
    persistClaimResumptions.mockResolvedValue({ pending: [listing], resumptions: new Map() });
});

describe('a claimed draft an agreement holds back', () => {
    it.each([
        'TRIAL_START_BLOCKED',
        'AGREEMENT_RESPONSE_REQUIRED',
        'AGREEMENT_RESPONSE_CLOSING'
    ])('stays pending on %s', async (reason) => {
        publish.mockRejectedValue(
            new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'Refused', undefined, reason)
        );

        const [result] = await publishClaimedListings({ userId: 'customer' });

        expect(result).toMatchObject({ state: 'PENDING', reason: null });
        expect(accountClaimModel.settleListing).not.toHaveBeenCalled();
    });
});
