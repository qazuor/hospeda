import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    listListingNotices,
    readOwnTrialPlan,
    reportFixed
} from '../../../src/services/listing-notices/listing-notices.service';

const mocks = vi.hoisted(() => ({
    readOwnerListingNotices: vi.fn(),
    readListing: vi.fn(),
    findUnits: vi.fn(),
    lock: vi.fn(),
    reportFixed: vi.fn(),
    readOpenFixRequest: vi.fn(),
    enqueueNotice: vi.fn(),
    transactionTx: undefined as unknown,
    coverage: vi.fn(),
    effectiveSet: vi.fn(),
    warn: vi.fn(),
    trialRows: [] as unknown[],
    eqCalls: [] as unknown[][]
}));

vi.mock('@repo/db', () => {
    const chain = {
        select: () => chain,
        from: () => chain,
        innerJoin: () => chain,
        where: () => chain,
        limit: async () => mocks.trialRows
    };
    const db = {
        ...chain,
        transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db)
    };
    mocks.transactionTx = db;
    return {
        getDb: () => db,
        accommodationUnitModel: { findByAccommodationIds: mocks.findUnits },
        domainEvent: {},
        trials: {},
        plans: {},
        trialRedemptions: {},
        listingNoticesModel: { readOwnerListingNotices: mocks.readOwnerListingNotices },
        listingPublicationModel: { readListing: mocks.readListing, lock: mocks.lock },
        listingModerationModel: {
            reportFixed: mocks.reportFixed,
            readOpenFixRequest: mocks.readOpenFixRequest
        }
    };
});
vi.mock('drizzle-orm', () => ({
    and: () => ({}),
    eq: (...args: unknown[]) => {
        mocks.eqCalls.push(args);
        return {};
    }
}));
vi.mock(
    '@repo/service-core',
    async (importOriginal) => await importOriginal<Record<string, unknown>>()
);
vi.mock('../../../src/utils/clock', () => ({
    getClock: () => ({ clock: { now: () => new Date('2026-10-13T12:00:00.000Z') } })
}));
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        billing: { coverage: mocks.coverage },
        effectiveSet: mocks.effectiveSet
    })
}));
vi.mock('../../../src/utils/logger', () => ({ apiLogger: { warn: mocks.warn, error: vi.fn() } }));
vi.mock('../../../src/services/listing-notices/fix-reported-notice', () => ({
    enqueueFixReportedNotice: mocks.enqueueNotice
}));

const OWNER = '77777777-7777-4777-8777-777777777777';
const LISTING = '88888888-8888-4888-8888-888888888888';

describe('TEST:V8a:7 listListingNotices fails closed', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.trialRows = [];
        mocks.readOwnerListingNotices.mockResolvedValue([]);
    });

    it('throws when the coverage read fails, instead of inventing covered', async () => {
        // Arrange
        mocks.coverage.mockRejectedValue(new Error('billing down'));

        // Act + Assert
        await expect(
            listListingNotices({ userId: OWNER, vertical: VerticalEnum.ACCOMMODATION })
        ).rejects.toThrow('billing down');
    });

    it('reads coverage ONCE for the owner and vertical', async () => {
        // Arrange
        mocks.coverage.mockResolvedValue({ covered: false, sources: [] });

        // Act
        const result = await listListingNotices({
            userId: OWNER,
            vertical: VerticalEnum.VENUE
        });

        // Assert
        expect(result).toEqual({ trialRunning: false, items: [] });
        expect(mocks.coverage).toHaveBeenCalledTimes(1);
        expect(mocks.coverage).toHaveBeenCalledWith({
            userId: OWNER,
            vertical: VerticalEnum.VENUE
        });
        expect(mocks.readOwnerListingNotices).toHaveBeenCalledWith({
            vertical: VerticalEnum.VENUE,
            ownerId: OWNER
        });
    });
});

describe('HOS-1997 the quota read is best effort', () => {
    const liftedRow = (id: string, daysAgo: number) => ({
        id,
        publicationStatus: 'UNPUBLISHED_BY_BILLING',
        deletionAnnouncedAt: null,
        family: 'SINGLE',
        enteredCurrentStatus: null,
        openFixRequest: null,
        lastLift: {
            at: new Date(new Date('2026-10-13T12:00:00.000Z').getTime() - daysAgo * 86_400_000),
            returnedTo: 'UNPUBLISHED_BY_BILLING'
        }
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.trialRows = [];
        mocks.coverage.mockResolvedValue({ covered: true, sources: [] });
    });

    it('still answers every notice, with the generic lift text, when effectiveSet throws', async () => {
        // Arrange
        mocks.readOwnerListingNotices.mockResolvedValue([liftedRow(LISTING, 2)]);
        mocks.effectiveSet.mockRejectedValue(new Error('entitlements down'));

        // Act
        const result = await listListingNotices({
            userId: OWNER,
            vertical: VerticalEnum.ACCOMMODATION
        });

        // Assert
        const kinds = result.items[0]?.notices.map((notice) => notice.kind);
        expect(kinds).toEqual(['SURPLUS', 'MODERATION_LIFTED']);
        const lifted = result.items[0]?.notices.find((n) => n.kind === 'MODERATION_LIFTED');
        expect(lifted).not.toHaveProperty('unpublishedBecause');
        expect(mocks.warn).toHaveBeenCalledTimes(1);
    });

    it('does not read the quota for a lift outside the display window', async () => {
        // Arrange
        mocks.readOwnerListingNotices.mockResolvedValue([liftedRow(LISTING, 40)]);

        // Act
        await listListingNotices({ userId: OWNER, vertical: VerticalEnum.ACCOMMODATION });

        // Assert
        expect(mocks.effectiveSet).not.toHaveBeenCalled();
    });
});

describe('HOS-55 the units of complexes and hotels', () => {
    const ownRow = (id: string, family: string, publicationStatus = 'PUBLISHED') => ({
        id,
        name: 'Cabañas del Río',
        publicationStatus,
        deletionAnnouncedAt: null,
        family,
        unitNoun: family === 'SINGLE' ? null : 'CABIN',
        enteredCurrentStatus: null,
        openFixRequest: null,
        lastLift: null
    });
    const read = () => listListingNotices({ userId: OWNER, vertical: VerticalEnum.ACCOMMODATION });

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.trialRows = [];
        mocks.coverage.mockResolvedValue({ covered: false, sources: [] });
    });

    it('reads no unit, and says nothing new, for an owner of common listings', async () => {
        mocks.readOwnerListingNotices.mockResolvedValue([ownRow(LISTING, 'SINGLE')]);

        const result = await read();

        expect(mocks.findUnits).not.toHaveBeenCalled();
        expect(result.items[0]).not.toHaveProperty('units');
    });

    it('reads the units of every complex once, and skips the purged ones', async () => {
        mocks.readOwnerListingNotices.mockResolvedValue([
            ownRow(LISTING, 'COMPLEX'),
            ownRow(OWNER, 'COMPLEX', 'PURGED')
        ]);
        mocks.findUnits.mockResolvedValue([
            { accommodationId: LISTING, status: 'PUBLISHED' },
            { accommodationId: LISTING, status: 'DRAFT' }
        ]);

        const result = await read();

        expect(mocks.findUnits).toHaveBeenCalledTimes(1);
        expect(mocks.findUnits).toHaveBeenCalledWith({ accommodationIds: [LISTING] });
        expect(result.items[0]?.units).toEqual({
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            loaded: 2,
            underCap: 1
        });
        expect(result.items[1]).not.toHaveProperty('units');
    });

    it('fails the read when the units cannot be read, instead of answering zero', async () => {
        mocks.readOwnerListingNotices.mockResolvedValue([ownRow(LISTING, 'COMPLEX')]);
        mocks.findUnits.mockRejectedValue(new Error('units down'));

        await expect(read()).rejects.toThrow('units down');
    });
});

describe('TEST:V8a:7 reportFixed (row 30, H4)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.readListing.mockResolvedValue({ id: LISTING, ownerId: OWNER });
        mocks.readOpenFixRequest.mockResolvedValue({
            id: '99999999-9999-4999-8999-999999999999',
            reason: 'Falta horario',
            suggestedDate: '2026-10-20',
            openedAt: new Date('2026-10-10T10:00:00.000Z')
        });
        mocks.enqueueNotice.mockResolvedValue({ status: 'ENQUEUED', enqueued: 1, recipients: 1 });
    });

    it('takes the owner lock and answers the written instant', async () => {
        // Arrange
        const at = new Date('2026-10-13T12:00:00.000Z');
        mocks.reportFixed.mockResolvedValue({ status: 'REPORTED', at });

        // Act
        const result = await reportFixed({
            vertical: VerticalEnum.EXPERIENCE,
            listingId: LISTING
        });

        // Assert
        expect(result).toEqual({ ownerReportedFixedAt: '2026-10-13T12:00:00.000Z' });
        expect(mocks.lock).toHaveBeenCalledWith(
            expect.objectContaining({ key: `trial-start:${OWNER}:experience` })
        );
        expect(mocks.readListing).toHaveBeenCalledTimes(2);
    });

    it('answers the first instant on a repeat', async () => {
        // Arrange
        const first = new Date('2026-10-10T08:00:00.000Z');
        mocks.reportFixed.mockResolvedValue({ status: 'ALREADY', at: first });

        // Act
        const result = await reportFixed({
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: LISTING
        });

        // Assert
        expect(result).toEqual({ ownerReportedFixedAt: first.toISOString() });
    });

    it('is a 409 NO_OPEN_FIX_REQUEST without an open request', async () => {
        // Arrange
        mocks.reportFixed.mockResolvedValue({ status: 'NO_OPEN' });

        // Act
        const error = await reportFixed({
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: LISTING
        }).catch((caught: unknown) => caught);

        // Assert
        expect(error).toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'NO_OPEN_FIX_REQUEST'
        });
    });

    it('is a 404 when the listing is gone', async () => {
        // Arrange
        mocks.readListing.mockResolvedValue(null);

        // Act
        const error = await reportFixed({
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: LISTING
        }).catch((caught: unknown) => caught);

        // Assert
        expect(error).toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
        expect(mocks.reportFixed).not.toHaveBeenCalled();
    });

    describe('TEST:1701:5 AC:1701:1 AC:1701:3 reportFixed notifies staff once', () => {
        it('enqueues one notice for REPORTED with the re-read request and model instant', async () => {
            const at = new Date('2026-10-13T11:59:00.000Z');
            mocks.reportFixed.mockResolvedValue({ status: 'REPORTED', at });
            const result = await reportFixed({
                vertical: VerticalEnum.EXPERIENCE,
                listingId: LISTING
            });
            expect(result).toEqual({ ownerReportedFixedAt: at.toISOString() });
            expect(mocks.enqueueNotice).toHaveBeenCalledTimes(1);
            expect(mocks.enqueueNotice.mock.calls).toEqual([
                [
                    {
                        tx: mocks.transactionTx,
                        vertical: VerticalEnum.EXPERIENCE,
                        listingId: LISTING,
                        ownerId: OWNER,
                        fixRequest: {
                            id: '99999999-9999-4999-8999-999999999999',
                            reason: 'Falta horario',
                            suggestedDate: '2026-10-20',
                            openedAt: new Date('2026-10-10T10:00:00.000Z')
                        },
                        reportedAt: at
                    }
                ]
            ]);
        });

        it('does not notify on ALREADY', async () => {
            mocks.reportFixed.mockResolvedValue({
                status: 'ALREADY',
                at: new Date('2026-10-10T08:00:00.000Z')
            });
            await reportFixed({ vertical: VerticalEnum.ACCOMMODATION, listingId: LISTING });
            expect(mocks.enqueueNotice).not.toHaveBeenCalled();
        });

        it('does not notify on NO_OPEN', async () => {
            mocks.reportFixed.mockResolvedValue({ status: 'NO_OPEN' });
            await expect(
                reportFixed({ vertical: VerticalEnum.ACCOMMODATION, listingId: LISTING })
            ).rejects.toMatchObject({ reason: 'NO_OPEN_FIX_REQUEST' });
            expect(mocks.enqueueNotice).not.toHaveBeenCalled();
        });

        it('returns the reported instant when notice enqueue fails', async () => {
            const at = new Date('2026-10-13T11:59:00.000Z');
            mocks.reportFixed.mockResolvedValue({ status: 'REPORTED', at });
            mocks.enqueueNotice.mockResolvedValue({ status: 'ENQUEUE_FAILED' });
            expect(
                await reportFixed({ vertical: VerticalEnum.EXPERIENCE, listingId: LISTING })
            ).toEqual({ ownerReportedFixedAt: at.toISOString() });
        });
    });
});

describe('HOS-2328 readOwnTrialPlan', () => {
    beforeEach(() => {
        mocks.trialRows = [];
        mocks.eqCalls = [];
    });

    it('answers the catalog row of the trial plan, with the version in force at start', async () => {
        // Arrange
        mocks.trialRows = [{ slug: 'venue-basico', name: 'Venue trial', planVersionId: 'v-1' }];

        // Act
        const plan = await readOwnTrialPlan({ userId: OWNER, vertical: VerticalEnum.VENUE });

        // Assert: the read is filtered on THIS person and vertical
        expect(plan).toEqual({ slug: 'venue-basico', name: 'Venue trial', planVersionId: 'v-1' });
        const filtered = mocks.eqCalls.map((args) => args[1]);
        expect(filtered).toContain(OWNER);
        expect(filtered).toContain(VerticalEnum.VENUE);
    });

    it('is null without a trial row', async () => {
        // Act
        const plan = await readOwnTrialPlan({ userId: OWNER, vertical: VerticalEnum.TOURIST });

        // Assert
        expect(plan).toBeNull();
    });
});
