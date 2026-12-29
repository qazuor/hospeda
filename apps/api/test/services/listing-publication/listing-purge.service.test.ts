import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    purgeListing: vi.fn(),
    execute: vi.fn(),
    hasConfirmedReservations: vi.fn(),
    hasConfirmedSeats: vi.fn()
}));

vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    VenueReservationService: class {
        hasConfirmedReservations = mocks.hasConfirmedReservations;
    },
    ExperienceReservationService: class {
        hasConfirmedReservations = mocks.hasConfirmedSeats;
    }
}));

vi.mock('@repo/db', () => ({ getDb: () => ({ execute: mocks.execute }) }));
vi.mock('../../../../../packages/verticals/src/publication/purge-listing', () => ({
    purgeListing: (...args: unknown[]) => mocks.purgeListing(...args)
}));
vi.mock('../../../src/utils/listing-publication/ports', () => ({
    getListingPublicationPorts: () => ({ unitOfWork: {}, clock: {} })
}));
vi.mock('../../../src/utils/listing-publication/purge-ports', () => ({
    getPurgeAfterCommit: () => ({})
}));

import {
    ListingPurgeService,
    mapPurgeOnRequestFailure
} from '../../../src/services/listing-publication/listing-purge.service';

const OWNER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const admin = { id: ADMIN, roles: [], permissions: [] };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockResolvedValue({ rows: [{ ownerId: OWNER, createdById: OWNER }] });
    mocks.hasConfirmedReservations.mockResolvedValue({ data: { hasConfirmed: false } });
    mocks.hasConfirmedSeats.mockResolvedValue({ data: { hasConfirmed: false } });
});

describe('TEST:V8a:10 action 23 service (purgeOnRequest)', () => {
    it.each([
        ['LISTING_NOT_FOUND', ServiceErrorCode.NOT_FOUND],
        ['NOT_OWNER', ServiceErrorCode.ALREADY_EXISTS],
        ['INVALID_FROM', ServiceErrorCode.NOT_FOUND],
        ['REASON_REQUIRED', ServiceErrorCode.VALIDATION_ERROR],
        ['STATE_CHANGED', ServiceErrorCode.ALREADY_EXISTS]
    ] as const)('maps the PB12 failure %s to %s', (reason, code) => {
        expect(mapPurgeOnRequestFailure(reason).code).toBe(code);
    });

    it('runs PB12 as support, with the authorized subject as the owner PB12 compares under its lock', async () => {
        // Arrange
        mocks.purgeListing.mockResolvedValue({ purged: true, warnings: [] });

        // Act
        const result = await new ListingPurgeService().purgeOnRequest({
            actor: admin,
            vertical: VerticalEnum.ACCOMMODATION,
            id: LISTING,
            reason: 'Juan asked us',
            expectedOwnerId: OWNER
        });

        // Assert
        expect(result).toEqual({ purged: true });
        expect(mocks.execute).not.toHaveBeenCalled();
        expect(mocks.purgeListing).toHaveBeenCalledWith(
            expect.objectContaining({
                actor: { kind: 'support', adminId: ADMIN, ownerId: OWNER, reason: 'Juan asked us' },
                vertical: VerticalEnum.ACCOMMODATION,
                listingId: LISTING,
                correlationId: expect.any(String)
            })
        );
    });

    it('answers 404 without calling PB12 when no subject was authorized', async () => {
        await expect(
            new ListingPurgeService().purgeOnRequest({
                actor: admin,
                vertical: VerticalEnum.VENUE,
                id: LISTING,
                reason: 'x',
                expectedOwnerId: null
            })
        ).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
        expect(mocks.purgeListing).not.toHaveBeenCalled();
    });

    it('HOS-1040: refuses an experience that holds confirmed seats on a future departure', async () => {
        // Arrange
        mocks.hasConfirmedSeats.mockResolvedValue({ data: { hasConfirmed: true } });

        // Act
        const outcome = new ListingPurgeService().purge({
            actor: { id: OWNER, roles: [], permissions: [] },
            vertical: VerticalEnum.EXPERIENCE,
            id: LISTING
        });

        // Assert
        await expect(outcome).rejects.toMatchObject({
            reason: 'HAS_CONFIRMED_RESERVATIONS'
        });
        expect(mocks.purgeListing).not.toHaveBeenCalled();
    });

    it('throws the mapped error when PB12 refuses', async () => {
        mocks.purgeListing.mockResolvedValue({ purged: false, reason: 'INVALID_FROM' });

        await expect(
            new ListingPurgeService().purgeOnRequest({
                actor: admin,
                vertical: VerticalEnum.EXPERIENCE,
                id: LISTING,
                reason: 'x',
                expectedOwnerId: OWNER
            })
        ).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
    });
});

describe('HOS-2275 a venue with CONFIRMED reservations cannot be purged', () => {
    it('refuses the owner purge with 409 and the stable reason, before PB12 runs', async () => {
        // Arrange
        mocks.hasConfirmedReservations.mockResolvedValue({ data: { hasConfirmed: true } });

        // Act
        const outcome = new ListingPurgeService().purge({
            actor: { id: OWNER, roles: [], permissions: [] },
            vertical: VerticalEnum.VENUE,
            id: LISTING
        });

        // Assert
        await expect(outcome).rejects.toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'HAS_CONFIRMED_RESERVATIONS',
            details: { reason: 'HAS_CONFIRMED_RESERVATIONS' }
        });
        expect(mocks.hasConfirmedReservations).toHaveBeenCalledWith({ venueId: LISTING });
        expect(mocks.purgeListing).not.toHaveBeenCalled();
    });

    it('refuses the support purge the same way', async () => {
        // Arrange
        mocks.hasConfirmedReservations.mockResolvedValue({ data: { hasConfirmed: true } });

        // Act
        const outcome = new ListingPurgeService().purgeOnRequest({
            actor: admin,
            vertical: VerticalEnum.VENUE,
            id: LISTING,
            reason: 'Owner asked',
            expectedOwnerId: OWNER
        });

        // Assert
        await expect(outcome).rejects.toMatchObject({ reason: 'HAS_CONFIRMED_RESERVATIONS' });
        expect(mocks.purgeListing).not.toHaveBeenCalled();
    });

    it('purges a venue with no confirmed reservation', async () => {
        // Arrange
        mocks.purgeListing.mockResolvedValue({ purged: true, warnings: [] });

        // Act
        const result = await new ListingPurgeService().purge({
            actor: { id: OWNER, roles: [], permissions: [] },
            vertical: VerticalEnum.VENUE,
            id: LISTING
        });

        // Assert
        expect(result).toEqual({ purged: true });
    });

    it('never asks about reservations for an accommodation', async () => {
        // Arrange
        mocks.purgeListing.mockResolvedValue({ purged: true, warnings: [] });

        // Act
        await new ListingPurgeService().purge({
            actor: { id: OWNER, roles: [], permissions: [] },
            vertical: VerticalEnum.ACCOMMODATION,
            id: LISTING
        });

        // Assert
        expect(mocks.hasConfirmedReservations).not.toHaveBeenCalled();
    });
});
