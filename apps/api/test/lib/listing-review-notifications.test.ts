/**
 * The owner notice of a review that became public (HOS-3050, three verticals by
 * HOS-3116).
 *
 * Pins WHEN it fires (only for the caller that wins the conditional claim of a live,
 * APPROVED, ACTIVE review, on a listing that is neither deleted nor PURGED), WHO gets
 * it (the listing's owner, in their language), WHAT it carries (rating and listing
 * name, never the text) and that nothing here can break the request.
 *
 * @module test/lib/listing-review-notifications
 */

import { VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockTrySend, mockLimit, mockLocale, mockSelect, claims, releases } = vi.hoisted(() => ({
    claims: { accommodation: vi.fn(), venue: vi.fn(), experience: vi.fn() },
    releases: { accommodation: vi.fn(), venue: vi.fn(), experience: vi.fn() },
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
    accommodations: { name: 'accommodations.name', id: 'accommodations.id', tag: 'accommodations' },
    accommodationReviewModel: {
        claimOwnerNotice: claims.accommodation,
        releaseOwnerNotice: releases.accommodation
    },
    venueReviewModel: { claimOwnerNotice: claims.venue, releaseOwnerNotice: releases.venue },
    experienceReviewModel: {
        claimOwnerNotice: claims.experience,
        releaseOwnerNotice: releases.experience
    },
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

const { notifyListingReviewPublished, buildListingReviewsPanelUrl } = await import(
    '../../src/lib/listing-review-notifications.js'
);

const LISTING_ID = '11111111-1111-4111-8111-111111111111';
const REVIEW_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_ROW = {
    listingName: 'Parrilla Don José',
    publicationStatus: 'PUBLISHED',
    ownerId: '22222222-2222-4222-8222-222222222222',
    ownerEmail: 'dueno@example.com',
    ownerName: 'Ana'
};
const LISTING_KEY = {
    [VerticalEnum.ACCOMMODATION]: 'accommodationId',
    [VerticalEnum.VENUE]: 'venueId',
    [VerticalEnum.EXPERIENCE]: 'experienceId'
} as const;
const CLAIMED_AT = new Date('2026-12-16T10:00:00.000Z');
const VERTICALS = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;

/** The claim of `vertical` wins once, with a 4.5 rating. */
function winClaim(vertical: (typeof VERTICALS)[number]) {
    claims[vertical].mockResolvedValue({
        averageRating: 4.5,
        [LISTING_KEY[vertical]]: LISTING_ID,
        claimedAt: CLAIMED_AT
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    mockLimit.mockResolvedValue([OWNER_ROW]);
    mockLocale.mockResolvedValue('es');
    mockTrySend.mockResolvedValue({ delivered: true, disposition: 'sent' });
    for (const vertical of VERTICALS) releases[vertical].mockResolvedValue(true);
    for (const vertical of VERTICALS) claims[vertical].mockResolvedValue(null);
    // select().from(table).innerJoin().where().limit() -> rows. `from` records the table.
    mockSelect.mockImplementation(() => ({
        from: (table: unknown) => ({
            innerJoin: () => ({
                where: () => ({ limit: () => mockLimit(table) })
            })
        })
    }));
});

describe('notifyListingReviewPublished', () => {
    it.each(VERTICALS)('tells the owner of a %s the review is public', async (vertical) => {
        // Arrange
        winClaim(vertical);

        // Act
        await notifyListingReviewPublished({ vertical, reviewId: REVIEW_ID });

        // Assert
        expect(claims[vertical]).toHaveBeenCalledWith({ id: REVIEW_ID });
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
                panelUrl: buildListingReviewsPanelUrl({
                    vertical,
                    listingId: LISTING_ID,
                    locale: 'es'
                })
            })
        );
    });

    it('never carries the review text', async () => {
        winClaim(VerticalEnum.VENUE);

        await notifyListingReviewPublished({ vertical: VerticalEnum.VENUE, reviewId: REVIEW_ID });

        const payload = mockTrySend.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(Object.keys(payload)).not.toEqual(
            expect.arrayContaining(['content', 'title', 'reviewText'])
        );
    });

    it.each([
        [VerticalEnum.ACCOMMODATION, 'accommodations'],
        [VerticalEnum.VENUE, 'venues'],
        [VerticalEnum.EXPERIENCE, 'experiences']
    ] as const)('reads the listing of the %s vertical', async (vertical, tag) => {
        winClaim(vertical);

        await notifyListingReviewPublished({ vertical, reviewId: REVIEW_ID });

        expect(mockLimit).toHaveBeenCalledWith(expect.objectContaining({ tag }));
    });

    it('writes the notice in the owner language and links to that locale', async () => {
        winClaim(VerticalEnum.VENUE);
        mockLocale.mockResolvedValue('pt');

        await notifyListingReviewPublished({ vertical: VerticalEnum.VENUE, reviewId: REVIEW_ID });

        expect(mockTrySend).toHaveBeenCalledWith(
            expect.objectContaining({
                locale: 'pt',
                reviewSubject: 'pt:Parrilla Don José',
                panelUrl: expect.stringContaining('/pt/mi-cuenta/comercio/venue/')
            })
        );
    });

    it.each(
        VERTICALS
    )('sends nothing for a %s review that is not claimable (held, rejected, already announced)', async (vertical) => {
        // Arrange: the conditional write matched nothing (default in beforeEach)

        // Act
        await notifyListingReviewPublished({ vertical, reviewId: REVIEW_ID });

        // Assert
        expect(mockTrySend).not.toHaveBeenCalled();
        expect(mockLimit).not.toHaveBeenCalled();
    });

    it('does not send when the listing is PURGED', async () => {
        winClaim(VerticalEnum.VENUE);
        mockLimit.mockResolvedValue([{ ...OWNER_ROW, publicationStatus: 'PURGED' }]);

        await notifyListingReviewPublished({ vertical: VerticalEnum.VENUE, reviewId: REVIEW_ID });

        expect(mockTrySend).not.toHaveBeenCalled();
    });

    it('does not send when the listing or its owner cannot be found', async () => {
        winClaim(VerticalEnum.VENUE);
        mockLimit.mockResolvedValue([]);

        await notifyListingReviewPublished({ vertical: VerticalEnum.VENUE, reviewId: REVIEW_ID });

        expect(mockTrySend).not.toHaveBeenCalled();
    });

    it('swallows a failing send so the request is never reported as failed', async () => {
        winClaim(VerticalEnum.VENUE);
        mockTrySend.mockRejectedValue(new Error('transport down'));

        await expect(
            notifyListingReviewPublished({ vertical: VerticalEnum.VENUE, reviewId: REVIEW_ID })
        ).resolves.toBeUndefined();
    });

    it('swallows a failing claim', async () => {
        claims.venue.mockRejectedValue(new Error('db down'));

        await expect(
            notifyListingReviewPublished({ vertical: VerticalEnum.VENUE, reviewId: REVIEW_ID })
        ).resolves.toBeUndefined();
        expect(mockTrySend).not.toHaveBeenCalled();
    });
});

describe('giving the claim back when nothing will deliver the notice', () => {
    const run = (vertical: (typeof VERTICALS)[number] = VerticalEnum.VENUE) =>
        notifyListingReviewPublished({ vertical, reviewId: REVIEW_ID });

    it.each(
        VERTICALS
    )('%s: releases the claim when the send failed and NO retry was queued', async (vertical) => {
        winClaim(vertical);
        mockTrySend.mockResolvedValue({
            delivered: false,
            disposition: 'send-failed',
            retryEnqueued: false
        });

        await run(vertical);

        expect(releases[vertical]).toHaveBeenCalledTimes(1);
        expect(releases[vertical]).toHaveBeenCalledWith({ id: REVIEW_ID, claimedAt: CLAIMED_AT });
    });

    it.each([
        ['queued', { retryEnqueued: true }],
        ['unknown', {}]
    ])('keeps the claim when the send failed but the retry is %s (the service retries it)', async (_name, extra) => {
        winClaim(VerticalEnum.VENUE);
        mockTrySend.mockResolvedValue({ delivered: false, disposition: 'send-failed', ...extra });

        await run();

        expect(releases.venue).not.toHaveBeenCalled();
    });

    it('releases the claim when the owner cannot be resolved', async () => {
        winClaim(VerticalEnum.VENUE);
        mockLimit.mockResolvedValue([]);

        await run();

        expect(releases.venue).toHaveBeenCalledWith({ id: REVIEW_ID, claimedAt: CLAIMED_AT });
    });

    it('keeps the claim when the send THROWS (the mail may have gone out)', async () => {
        winClaim(VerticalEnum.VENUE);
        mockTrySend.mockRejectedValue(new Error('timeout'));

        await run();

        expect(releases.venue).not.toHaveBeenCalled();
    });

    it.each([
        'error',
        'unavailable',
        'skipped',
        'sent'
    ] as const)('keeps the claim for the %s outcome', async (disposition) => {
        winClaim(VerticalEnum.VENUE);
        mockTrySend.mockResolvedValue({ delivered: disposition === 'sent', disposition });

        await run();

        expect(releases.venue).not.toHaveBeenCalled();
    });

    it('keeps the claim of a PURGED listing (deliberately not announced)', async () => {
        winClaim(VerticalEnum.VENUE);
        mockLimit.mockResolvedValue([{ ...OWNER_ROW, publicationStatus: 'PURGED' }]);

        await run();

        expect(releases.venue).not.toHaveBeenCalled();
    });

    it('never fails the request when the release itself fails', async () => {
        winClaim(VerticalEnum.VENUE);
        mockTrySend.mockResolvedValue({
            delivered: false,
            disposition: 'send-failed',
            retryEnqueued: false
        });
        releases.venue.mockRejectedValue(new Error('db down'));

        await expect(run()).resolves.toBeUndefined();
    });
});

describe('a review announced twice', () => {
    it('sends exactly one notice: only the caller that won the conditional claim notifies', async () => {
        // Arrange: the claim answers a row to the first caller only (create path, then an
        // admin approval; or two concurrent approvals)
        claims.venue
            .mockResolvedValueOnce({
                averageRating: 4.5,
                venueId: LISTING_ID,
                claimedAt: CLAIMED_AT
            })
            .mockResolvedValue(null);
        const announce = () =>
            notifyListingReviewPublished({ vertical: VerticalEnum.VENUE, reviewId: REVIEW_ID });

        // Act
        await Promise.all([announce(), announce()]);
        await announce();

        // Assert
        expect(mockTrySend).toHaveBeenCalledTimes(1);
    });
});

describe('buildListingReviewsPanelUrl', () => {
    it('builds the per-listing panel link of a venue or experience without a double slash', () => {
        expect(
            buildListingReviewsPanelUrl({
                vertical: VerticalEnum.VENUE,
                listingId: LISTING_ID,
                locale: 'en'
            })
        ).toBe(`https://hospeda.com.ar/en/mi-cuenta/comercio/venue/${LISTING_ID}/resenas/`);
    });

    it('links an accommodation owner to the shared received-reviews panel', () => {
        expect(
            buildListingReviewsPanelUrl({
                vertical: VerticalEnum.ACCOMMODATION,
                listingId: LISTING_ID,
                locale: 'es'
            })
        ).toBe('https://hospeda.com.ar/es/mi-cuenta/resenas-recibidas/');
    });
});
