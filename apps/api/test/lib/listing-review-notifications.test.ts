/**
 * The owner notice of an approved venue or experience review (HOS-3050).
 *
 * Pins WHEN it fires (only on the transition into APPROVED, on an ACTIVE review of
 * a listing that is neither deleted nor PURGED), WHO gets it (the listing's owner,
 * in their language) and that nothing here can break the admin's request.
 *
 * @module test/lib/listing-review-notifications
 */

import { VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockTrySend, mockLimit, mockLocale, mockSelect } = vi.hoisted(() => ({
    mockTrySend: vi.fn(),
    mockLimit: vi.fn(),
    mockLocale: vi.fn(),
    mockSelect: vi.fn()
}));

vi.mock('../../src/utils/notification-helper', () => ({ trySendNotification: mockTrySend }));
vi.mock('../../src/services/notification-recipient-locale', () => ({
    resolveRecipientLocale: mockLocale
}));
vi.mock('drizzle-orm', () => ({
    and: (...parts: unknown[]) => parts,
    eq: (_column: unknown, value: unknown) => ({ value }),
    isNull: (column: unknown) => ({ isNull: column })
}));
vi.mock('@repo/db', () => ({
    getDb: () => ({ select: mockSelect }),
    venues: { name: 'venues.name', id: 'venues.id', tag: 'venues' },
    experiences: { name: 'experiences.name', id: 'experiences.id', tag: 'experiences' },
    users: { id: 'users.id' }
}));
vi.mock('@repo/notifications', () => ({
    NotificationType: { LISTING_REVIEW_RECEIVED: 'listing_review_received' },
    buildListingReviewReceivedSubject: ({
        locale,
        listingName
    }: {
        locale: string;
        listingName: string;
    }) => ({ subject: `${locale}:${listingName}` })
}));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('../../src/utils/env', () => ({ env: { HOSPEDA_SITE_URL: 'https://hospeda.com.ar/' } }));

const { notifyListingReviewApproved, buildListingReviewsPanelUrl } = await import(
    '../../src/lib/listing-review-notifications.js'
);

const LISTING_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ROW = {
    listingName: 'Parrilla Don José',
    publicationStatus: 'PUBLISHED',
    ownerId: '22222222-2222-4222-8222-222222222222',
    ownerEmail: 'dueno@example.com',
    ownerName: 'Ana'
};
const APPROVED = { moderationState: 'APPROVED', lifecycleState: 'ACTIVE', averageRating: 4.5 };

beforeEach(() => {
    vi.clearAllMocks();
    mockLimit.mockResolvedValue([OWNER_ROW]);
    mockLocale.mockResolvedValue('es');
    // select().from(table).innerJoin().where().limit() -> rows. `from` records the table.
    mockSelect.mockImplementation(() => ({
        from: (table: unknown) => ({
            innerJoin: () => ({
                where: () => ({ limit: () => mockLimit(table) })
            })
        })
    }));
});

describe('notifyListingReviewApproved', () => {
    it.each([
        VerticalEnum.VENUE,
        VerticalEnum.EXPERIENCE
    ] as const)('tells the owner of a %s about a review approved from PENDING', async (vertical) => {
        // Act
        await notifyListingReviewApproved({
            vertical,
            listingId: LISTING_ID,
            transitioned: true,
            review: APPROVED
        });

        // Assert
        expect(mockTrySend).toHaveBeenCalledTimes(1);
        expect(mockTrySend).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'listing_review_received',
                recipientEmail: 'dueno@example.com',
                userId: OWNER_ROW.ownerId,
                locale: 'es',
                reviewSubject: 'es:Parrilla Don José',
                listingName: 'Parrilla Don José',
                averageRating: 4.5,
                panelUrl: `https://hospeda.com.ar/es/mi-cuenta/comercio/${vertical}/${LISTING_ID}/resenas/`
            })
        );
    });

    it('reads the listing of the vertical it was given', async () => {
        await notifyListingReviewApproved({
            vertical: VerticalEnum.EXPERIENCE,
            listingId: LISTING_ID,
            transitioned: true,
            review: APPROVED
        });

        expect(mockLimit).toHaveBeenCalledWith(expect.objectContaining({ tag: 'experiences' }));
    });

    it('writes the notice in the owner language and links to that locale', async () => {
        mockLocale.mockResolvedValue('pt');

        await notifyListingReviewApproved({
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            transitioned: true,
            review: APPROVED
        });

        expect(mockTrySend).toHaveBeenCalledWith(
            expect.objectContaining({
                locale: 'pt',
                reviewSubject: 'pt:Parrilla Don José',
                panelUrl: expect.stringContaining('/pt/mi-cuenta/comercio/venue/')
            })
        );
    });

    it('does not send when this decision did not change the state (another one already did)', async () => {
        await notifyListingReviewApproved({
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            transitioned: false,
            review: APPROVED
        });

        expect(mockTrySend).not.toHaveBeenCalled();
    });

    it.each(['PENDING', 'REJECTED'])('does not send for a review left %s', async (state) => {
        await notifyListingReviewApproved({
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            transitioned: true,
            review: { ...APPROVED, moderationState: state }
        });

        expect(mockTrySend).not.toHaveBeenCalled();
    });

    it('does not send for a review that is not ACTIVE', async () => {
        await notifyListingReviewApproved({
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            transitioned: true,
            review: { ...APPROVED, lifecycleState: 'INACTIVE' }
        });

        expect(mockTrySend).not.toHaveBeenCalled();
    });

    it('does not send when the listing is PURGED', async () => {
        mockLimit.mockResolvedValue([{ ...OWNER_ROW, publicationStatus: 'PURGED' }]);

        await notifyListingReviewApproved({
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            transitioned: true,
            review: APPROVED
        });

        expect(mockTrySend).not.toHaveBeenCalled();
    });

    it('does not send when the listing or its owner cannot be found', async () => {
        mockLimit.mockResolvedValue([]);

        await notifyListingReviewApproved({
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            transitioned: true,
            review: APPROVED
        });

        expect(mockTrySend).not.toHaveBeenCalled();
    });

    it('swallows a failing send so the admin decision is never reported as failed', async () => {
        mockTrySend.mockRejectedValue(new Error('transport down'));

        await expect(
            notifyListingReviewApproved({
                vertical: VerticalEnum.VENUE,
                listingId: LISTING_ID,
                transitioned: true,
                review: APPROVED
            })
        ).resolves.toBeUndefined();
    });
});

describe('two concurrent approvals of the same review', () => {
    it('send exactly one notice: only the call that won the conditional write notifies', async () => {
        // Arrange: the conditional write answers true to the first caller only
        let claimed = false;
        const claim = () => {
            const won = !claimed;
            claimed = true;
            return won;
        };
        const approve = () =>
            notifyListingReviewApproved({
                vertical: VerticalEnum.VENUE,
                listingId: LISTING_ID,
                transitioned: claim(),
                review: APPROVED
            });

        // Act
        await Promise.all([approve(), approve()]);

        // Assert
        expect(mockTrySend).toHaveBeenCalledTimes(1);
    });
});

describe('buildListingReviewsPanelUrl', () => {
    it('builds the per-listing panel link without a double slash', () => {
        expect(
            buildListingReviewsPanelUrl({
                vertical: VerticalEnum.VENUE,
                listingId: LISTING_ID,
                locale: 'en'
            })
        ).toBe(`https://hospeda.com.ar/en/mi-cuenta/comercio/venue/${LISTING_ID}/resenas/`);
    });
});
