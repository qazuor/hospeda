/**
 * HOS-2184: a listing owned by a sandbox (demo) account is never published.
 * `ListingPublicationService.publish` is the single publish entry point of
 * the website, the MCP tool and the admin; it refuses with
 * `SANDBOX_ACCOUNT_READ_ONLY` before PB1 (`publishListing`) runs, so no trial
 * starts and nothing is written. The SQL backstop in
 * `listingPublicationModel.setPublicationStatus` is covered by
 * `packages/db/test/integration/listing-publication-sandbox-owner.integration.test.ts`.
 *
 * Harness copied from `listing-publication.location-rule.test.ts`.
 */
import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getState: vi.fn(),
    findOwnOccupant: vi.fn(),
    getById: vi.fn(),
    getDb: vi.fn(),
    publishListing: vi.fn()
}));

vi.mock('@repo/db', async () => {
    const actual = await vi.importActual<typeof import('@repo/db')>('@repo/db');
    return {
        ...actual,
        getDb: mocks.getDb,
        users: { id: 'users.id', email: 'users.email', isSandboxAccount: 'users.isSandboxAccount' },
        accommodations: { id: 'accommodations.id' },
        listingLocationModel: {
            ...actual.listingLocationModel,
            getState: mocks.getState,
            findOwnOccupant: mocks.findOwnOccupant
        }
    };
});

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    const fakeService = vi.fn().mockImplementation(function () {
        return { getById: mocks.getById };
    });
    return {
        ...actual,
        AccommodationService: fakeService,
        VenueService: fakeService,
        ExperienceService: fakeService,
        computeTrialEmailPseudonym: () => ({ ok: true, pseudonym: 'pseudonym' })
    };
});

vi.mock('../../../../../packages/verticals/src/publication/publish-listing', () => ({
    publishListing: mocks.publishListing
}));
vi.mock('../../../src/utils/listing-publication/ports', () => ({
    getListingPublicationPorts: () => ({})
}));
vi.mock('../../../src/services/listing-media', () => ({ loadListingMedia: async () => ({}) }));
vi.mock('../../../src/services/listing-publication/listing-publish-completeness', () => ({
    evaluateListingPublishCompleteness: async () => ({ complete: true, missing: [] })
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { ListingPublicationService } from '../../../src/services/listing-publication/listing-publication.service';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LISTING = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const actor = { id: OWNER, roles: ['HOST'], permissions: [] } as never;

const givenOwnerRow = (row: Record<string, unknown>): void => {
    mocks.getDb.mockReturnValue({
        select: () => ({ from: () => ({ where: () => ({ limit: async () => [row] }) }) })
    });
};

const VERTICALS = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;

describe('ListingPublicationService.publish: sandbox owner (HOS-2184)', () => {
    const service = new ListingPublicationService();

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getById.mockResolvedValue({ data: { id: LISTING, ownerId: OWNER } });
        mocks.getState.mockResolvedValue({
            id: LISTING,
            ownerId: OWNER,
            locationKey: null,
            publicationStatus: 'DRAFT',
            hasException: false
        });
        mocks.findOwnOccupant.mockResolvedValue(null);
        mocks.publishListing.mockResolvedValue({ published: true });
    });

    it.each(
        VERTICALS
    )('refuses a sandbox owner with SANDBOX_ACCOUNT_READ_ONLY before PB1 (%s)', async (vertical) => {
        // Arrange
        givenOwnerRow({ id: OWNER, email: 'demo@example.com', isSandboxAccount: true });

        // Act + Assert
        await expect(service.publish({ actor, id: LISTING, vertical })).rejects.toMatchObject({
            code: ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY
        });
        expect(mocks.publishListing).not.toHaveBeenCalled();
    });

    it.each(
        VERTICALS
    )('lets a regular owner reach PB1 (%s, positive control)', async (vertical) => {
        // Arrange
        givenOwnerRow({ id: OWNER, email: 'owner@example.com', isSandboxAccount: false });

        // Act
        await service.publish({ actor, id: LISTING, vertical }).catch(() => undefined);

        // Assert
        expect(mocks.publishListing).toHaveBeenCalledTimes(1);
    });
});
