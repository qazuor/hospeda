/**
 * Who is in each direct email group (HOS-3815). One query per key of the closed catalogue
 * `DirectEmailSegmentKeySchema`: the `Record` type makes a missing one a compile error.
 *
 * Each query answers a `user_id` column with whoever meets the condition of the group. It does
 * NOT apply the exclusions every send has (deleted or banned account, opt-out, ...).
 */
import {
    type DirectEmailSegmentKey,
    PublicationStatusEnum,
    TrialStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { type SQL, sql } from 'drizzle-orm';
import type { ListingVertical } from '../listing/listing-publication.model.ts';

const DAY_MS = 86_400_000;

/** How old a draft has to be before its owner counts as "never published". */
const NEVER_PUBLISHED_MIN_AGE_DAYS = 3;
/** How far ahead `trial_ending_soon` looks. */
const TRIAL_ENDING_WINDOW_DAYS = 7;
/** How far back `trial_expired_not_subscribed` looks. */
const TRIAL_EXPIRED_WINDOW_DAYS = 60;

/** The three listing tables share the columns these queries read. */
const LISTING_TABLES: Readonly<Record<ListingVertical, SQL>> = {
    [VerticalEnum.ACCOMMODATION]: sql`accommodations`,
    [VerticalEnum.VENUE]: sql`venues`,
    [VerticalEnum.EXPERIENCE]: sql`experiences`
};

const addDays = (date: Date, days: number): Date => new Date(date.getTime() + days * DAY_MS);

/** Builds the query of a group for a given moment. */
export type DirectEmailSegmentQuery = (input: { readonly now: Date }) => SQL;

/**
 * Owners whose listings of a vertical are all drafts and never were anything else.
 *
 * "Never published" is not a column, and `trial` does not tell it either: whoever publishes with
 * a plan opens no trial, and a published listing can go back to draft. The source is the history
 * in `domain_event`. A listing older than the first event of that type may have been published
 * without leaving a trace, so its owner is left out: better not to write than to state something
 * false. For the same reason the history of deleted listings counts, and with no event at all
 * nobody is in the group.
 */
const neverPublished =
    (vertical: ListingVertical): DirectEmailSegmentQuery =>
    ({ now }) => {
        const table = LISTING_TABLES[vertical];
        return sql`
            SELECT l.owner_id AS user_id FROM ${table} l
            WHERE l.publication_status = ${PublicationStatusEnum.DRAFT}
                AND l.deleted_at IS NULL
                AND l.created_at < ${addDays(now, -NEVER_PUBLISHED_MIN_AGE_DAYS)}
                AND NOT EXISTS (
                    SELECT 1 FROM ${table} own
                    WHERE own.owner_id = l.owner_id
                        AND (
                            own.publication_status <> ${PublicationStatusEnum.DRAFT}
                            OR own.created_at < COALESCE(
                                (SELECT min(first.occurred_at) FROM domain_event first
                                    WHERE first.event_type = 'listing.status_changed'),
                                'infinity'::timestamptz
                            )
                            OR EXISTS (
                                SELECT 1 FROM domain_event published
                                WHERE published.event_type = 'listing.status_changed'
                                    AND published.entity_type = ${vertical}
                                    AND published.entity_id = own.id::text
                                    AND published.changes @> ${JSON.stringify([
                                        {
                                            field: 'publicationStatus',
                                            new: PublicationStatusEnum.PUBLISHED
                                        }
                                    ])}::jsonb
                            )
                        )
                )`;
    };

/** Owners with a live listing of a vertical in a publication status. */
const withListingIn = (vertical: ListingVertical, status: PublicationStatusEnum): SQL => sql`
    SELECT owner_id AS user_id FROM ${LISTING_TABLES[vertical]}
    WHERE publication_status = ${status} AND deleted_at IS NULL`;

/** The query of every group. */
export const DIRECT_EMAIL_SEGMENT_QUERIES: Readonly<
    Record<DirectEmailSegmentKey, DirectEmailSegmentQuery>
> = {
    accommodation_never_published: neverPublished(VerticalEnum.ACCOMMODATION),
    venue_never_published: neverPublished(VerticalEnum.VENUE),
    experience_never_published: neverPublished(VerticalEnum.EXPERIENCE),
    trial_ending_soon: ({ now }) => sql`
        SELECT user_id FROM trial
        WHERE status = ${TrialStatusEnum.TRIAL_ACTIVE}
            AND ends_at BETWEEN ${now} AND ${addDays(now, TRIAL_ENDING_WINDOW_DAYS)}`,
    trial_expired_not_subscribed: ({ now }) => sql`
        SELECT t.user_id FROM trial t
        WHERE t.status = ${TrialStatusEnum.TRIAL_EXPIRED}
            AND t.ends_at BETWEEN ${addDays(now, -TRIAL_EXPIRED_WINDOW_DAYS)} AND ${now}
            AND NOT EXISTS (
                SELECT 1 FROM subscription s
                WHERE s.user_id = t.user_id
                    AND s.vertical = t.vertical
                    AND s.class = 'PRINCIPAL'
                    AND s.status IN ('ACTIVE', 'GRACE_PERIOD', 'PAUSED', 'CANCEL_SCHEDULED')
            )`,
    listing_down_by_billing: () =>
        sql.join(
            [VerticalEnum.ACCOMMODATION, VerticalEnum.VENUE, VerticalEnum.EXPERIENCE].map(
                (vertical) =>
                    withListingIn(
                        vertical as ListingVertical,
                        PublicationStatusEnum.UNPUBLISHED_BY_BILLING
                    )
            ),
            sql` UNION `
        ),
    accommodation_published: () =>
        withListingIn(VerticalEnum.ACCOMMODATION, PublicationStatusEnum.PUBLISHED),
    venue_published: () => withListingIn(VerticalEnum.VENUE, PublicationStatusEnum.PUBLISHED),
    experience_published: () =>
        withListingIn(VerticalEnum.EXPERIENCE, PublicationStatusEnum.PUBLISHED),
    calendar_broken: () => sql`
        SELECT a.owner_id AS user_id FROM accommodations a
        INNER JOIN accommodation_calendar_sync c ON c.accommodation_id = a.id
        WHERE a.publication_status = ${PublicationStatusEnum.PUBLISHED}
            AND a.deleted_at IS NULL
            AND c.is_active
            AND c.last_sync_status = 'ERROR'`
};
