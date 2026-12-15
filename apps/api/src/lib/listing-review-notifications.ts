/**
 * The email an owner of a venue or experience gets when a review on their listing
 * is approved (HOS-3050), in the owner's web language.
 *
 * WHEN IT FIRES. A venue or experience review is born PENDING and only an admin
 * decision makes it public, so the notice rides on the approval, never on the
 * creation: a PENDING or REJECTED review is invisible to everybody including the
 * owner, and telling them about it would link to a panel that does not list it.
 * It fires once, on the transition INTO `APPROVED` (a second `APPROVED` decision
 * over an already approved review sends nothing), and never for a review that is
 * not ACTIVE or whose listing is deleted or PURGED (the same rule that hides the
 * review from the public pages).
 *
 * FIRE-AND-FORGET. The decision is already committed, so a missing owner row or a
 * transport outage resolves to silence and never turns the admin's request into a
 * failure.
 *
 * @module lib/listing-review-notifications
 */

import { experiences, getDb, users, venues } from '@repo/db';
import { buildListingReviewReceivedSubject, NotificationType } from '@repo/notifications';
import {
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PublicationStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { and, eq, isNull } from 'drizzle-orm';
import { resolveRecipientLocale } from '../services/notification-recipient-locale';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { trySendNotification } from '../utils/notification-helper';

/** The verticals whose reviews are moderated before they are public. */
export type ReviewNoticeVertical = typeof VerticalEnum.VENUE | typeof VerticalEnum.EXPERIENCE;

/**
 * The listing table of each vertical. Resolved lazily: the moderate routes import
 * this module at load time, and a table read at module scope would break every
 * suite that mocks `@repo/db` without these two exports.
 */
const LISTING_TABLES = {
    [VerticalEnum.VENUE]: () => venues,
    [VerticalEnum.EXPERIENCE]: () => experiences
} as const;

/**
 * Absolute link to the received-reviews panel of one venue or experience.
 *
 * @param input.vertical - `venue` or `experience`.
 * @param input.listingId - The listing.
 * @param input.locale - The owner's web language.
 */
export function buildListingReviewsPanelUrl(input: {
    readonly vertical: ReviewNoticeVertical;
    readonly listingId: string;
    readonly locale: string;
}): string {
    const site = env.HOSPEDA_SITE_URL.replace(/\/$/, '');
    return `${site}/${input.locale}/mi-cuenta/comercio/${input.vertical}/${encodeURIComponent(input.listingId)}/resenas/`;
}

/**
 * Tells the owner a review on their listing was approved. Never throws.
 *
 * @param input.vertical - `venue` or `experience`.
 * @param input.listingId - The reviewed listing.
 * @param input.previousReview - The review as it was BEFORE the decision (absent when it
 *   could not be read: then it counts as not yet approved).
 * @param input.review - The review as it is after the decision.
 */
export async function notifyListingReviewApproved(input: {
    readonly vertical: ReviewNoticeVertical;
    readonly listingId: string;
    readonly previousReview?: { readonly moderationState?: string | null } | null;
    readonly review: {
        readonly moderationState: string;
        readonly lifecycleState: string;
        readonly averageRating: number;
    };
}): Promise<void> {
    const { vertical, listingId, review } = input;
    if (review.moderationState !== ModerationStatusEnum.APPROVED) return;
    if (input.previousReview?.moderationState === ModerationStatusEnum.APPROVED) return;
    if (review.lifecycleState !== LifecycleStatusEnum.ACTIVE) return;

    try {
        const table = LISTING_TABLES[vertical]();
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
        if (!row?.ownerEmail) return;
        if (row.publicationStatus === PublicationStatusEnum.PURGED) return;

        const locale = await resolveRecipientLocale({ userId: row.ownerId });
        await trySendNotification({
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
            averageRating: review.averageRating,
            panelUrl: buildListingReviewsPanelUrl({ vertical, listingId, locale })
        });
    } catch (error) {
        apiLogger.warn(
            { error, vertical, listingId },
            '[listing-review-notifications] send failed, ignoring'
        );
    }
}
