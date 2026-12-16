/**
 * The email an owner gets when a review on their listing becomes public (HOS-3050,
 * extended to the three verticals by HOS-3116), in the owner's web language.
 *
 * WHEN IT FIRES. When the review becomes public, and only then: at creation if it
 * was born `APPROVED` (the content filter did not hold it), or when an admin
 * approves one the filter had held as `PENDING`. A held or `REJECTED` review is
 * invisible to everybody including the owner, and telling them about it would link
 * to a panel that does not list it. The notice carries the rating and the listing
 * name, never the review text.
 *
 * EXACTLY ONCE. The send is gated on a conditional write
 * (`claimOwnerNotice`: `owner_notified_at` NULL to now, only for a live, APPROVED,
 * ACTIVE review). Whoever wins that write sends; every other caller (a second
 * approval, a re-approval after a rejection, two concurrent requests) gets nothing.
 * The claim also re-checks the state in SQL, so a caller cannot announce a review
 * that is not public. A review whose listing is deleted or PURGED is claimed but
 * not announced (the same rule that hides it from the public pages).
 *
 * RELEASE. If the owner cannot be resolved, or the send failed and NO retry was queued (so
 * nothing will ever deliver it), the claim is given back (conditioned on the value this call wrote) so a later
 * approval can announce the review. A thrown error or a timeout never releases it, since the
 * mail may have gone out and a release would risk a duplicate.
 *
 * FIRE-AND-FORGET. The review is already committed, so a missing owner row or a
 * transport outage resolves to silence and never turns the request into a failure.
 *
 * @module lib/listing-review-notifications
 */

import {
    accommodationReviewModel,
    accommodations,
    experienceReviewModel,
    experiences,
    getDb,
    users,
    venueReviewModel,
    venues
} from '@repo/db';
import { buildListingReviewReceivedSubject, NotificationType } from '@repo/notifications';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { and, eq, isNull } from 'drizzle-orm';
import { resolveRecipientLocale } from '../services/notification-recipient-locale';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { trySendNotification } from '../utils/notification-helper';

/** The verticals whose owners are told about a review that became public. */
export type ReviewNoticeVertical =
    | typeof VerticalEnum.ACCOMMODATION
    | typeof VerticalEnum.VENUE
    | typeof VerticalEnum.EXPERIENCE;

/** What each vertical contributes: its listing table, review model and listing key. */
interface VerticalSources {
    readonly table: typeof accommodations | typeof venues | typeof experiences;
    readonly claim: (input: { readonly id: string }) => Promise<{
        readonly averageRating: number;
        readonly listingId: string;
        readonly claimedAt: Date;
    } | null>;
    readonly release: (input: {
        readonly id: string;
        readonly claimedAt: Date;
    }) => Promise<boolean>;
}

/**
 * Resolved lazily: the moderate and create routes import this module at load time,
 * and a table or model read at module scope would break every suite that mocks
 * `@repo/db` without these exports.
 */
const SOURCES: Readonly<Record<ReviewNoticeVertical, () => VerticalSources>> = {
    [VerticalEnum.ACCOMMODATION]: () => ({
        table: accommodations,
        claim: async (input) => {
            const row = await accommodationReviewModel.claimOwnerNotice(input);
            return row
                ? {
                      averageRating: row.averageRating,
                      listingId: row.accommodationId,
                      claimedAt: row.claimedAt
                  }
                : null;
        },
        release: (input) => accommodationReviewModel.releaseOwnerNotice(input)
    }),
    [VerticalEnum.VENUE]: () => ({
        table: venues,
        claim: async (input) => {
            const row = await venueReviewModel.claimOwnerNotice(input);
            return row
                ? {
                      averageRating: row.averageRating,
                      listingId: row.venueId,
                      claimedAt: row.claimedAt
                  }
                : null;
        },
        release: (input) => venueReviewModel.releaseOwnerNotice(input)
    }),
    [VerticalEnum.EXPERIENCE]: () => ({
        table: experiences,
        claim: async (input) => {
            const row = await experienceReviewModel.claimOwnerNotice(input);
            return row
                ? {
                      averageRating: row.averageRating,
                      listingId: row.experienceId,
                      claimedAt: row.claimedAt
                  }
                : null;
        },
        release: (input) => experienceReviewModel.releaseOwnerNotice(input)
    })
};

/**
 * Absolute link to the owner's received-reviews panel of a vertical: the shared
 * accommodation panel, or the per-listing panel of a venue or experience.
 *
 * @param input.vertical - The reviewed vertical.
 * @param input.listingId - The listing (ignored for accommodation, whose panel is shared).
 * @param input.locale - The owner's web language.
 */
export function buildListingReviewsPanelUrl(input: {
    readonly vertical: ReviewNoticeVertical;
    readonly listingId: string;
    readonly locale: string;
}): string {
    const site = env.HOSPEDA_SITE_URL.replace(/\/$/, '');
    if (input.vertical === VerticalEnum.ACCOMMODATION) {
        return `${site}/${input.locale}/mi-cuenta/resenas-recibidas/`;
    }
    return `${site}/${input.locale}/mi-cuenta/comercio/${input.vertical}/${encodeURIComponent(input.listingId)}/resenas/`;
}

/**
 * Tells the owner a review on their listing is public, once per review. Never throws.
 *
 * Call it right after a review is created and right after an admin approves one: it
 * decides by itself whether the review is public and not yet announced.
 *
 * @param input.vertical - The reviewed vertical.
 * @param input.reviewId - The review that may have just become public.
 */
export async function notifyListingReviewPublished(input: {
    readonly vertical: ReviewNoticeVertical;
    readonly reviewId: string;
}): Promise<void> {
    const { vertical, reviewId } = input;
    try {
        const sources = SOURCES[vertical]();
        const claimed = await sources.claim({ id: reviewId });
        if (!claimed) return;
        const { listingId, averageRating, claimedAt } = claimed;

        /** Gives the notice back after a KNOWN non-delivery, so a later approval can retry. */
        const release = async (reason: string): Promise<void> => {
            const released = await sources.release({ id: reviewId, claimedAt });
            apiLogger.warn(
                { vertical, reviewId, reason, released },
                '[listing-review-notifications] notice not delivered, claim released'
            );
        };

        const table = sources.table;
        const [row] = await getDb()
            .select({
                listingName: table.name,
                publicationStatus: table.publicationStatus,
                ownerId: users.id,
                ownerEmail: users.email,
                ownerName: users.displayName
            })
            .from(table)
            .innerJoin(users, eq(users.id, table.ownerId))
            .where(and(eq(table.id, listingId), isNull(table.deletedAt)))
            .limit(1);
        if (!row?.ownerEmail) {
            await release('recipient-unresolvable');
            return;
        }
        if (row.publicationStatus === PublicationStatusEnum.PURGED) return;

        const locale = await resolveRecipientLocale({ userId: row.ownerId });
        const outcome = await trySendNotification({
            type: NotificationType.LISTING_REVIEW_RECEIVED,
            recipientEmail: row.ownerEmail,
            recipientName: row.ownerName ?? '',
            userId: row.ownerId,
            locale,
            reviewSubject: buildListingReviewReceivedSubject({
                locale,
                listingName: row.listingName
            }).subject,
            listingName: row.listingName,
            averageRating,
            panelUrl: buildListingReviewsPanelUrl({ vertical, listingId, locale })
        });
        // The claim is given back only when NOTHING will deliver this notice: the owner could
        // not be resolved (above), or the transport failed AND no retry was queued (no retry
        // service, Redis absent, enqueue failed). When a retry is queued (or unknown) the
        // service's own retry covers delivery, and releasing would risk a duplicate. A thrown
        // error or timeout (`error`, `unavailable`) may still have delivered, and `skipped` is
        // the owner's own preference: all of those stay claimed.
        if (outcome.disposition === 'send-failed' && outcome.retryEnqueued === false) {
            await release('send-failed-no-retry');
        }
    } catch (error) {
        apiLogger.warn(
            { error, vertical, reviewId },
            '[listing-review-notifications] send failed, ignoring'
        );
    }
}
