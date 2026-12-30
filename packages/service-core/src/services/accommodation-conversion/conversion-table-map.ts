/**
 * What a merge does with every table tied to a listing (HOS-55, U13.11, docs/06 section 6). A test
 * reads the tables from the database and fails when one is not here, so a new one is decided and
 * not forgotten.
 *
 * It is about the rows of the ORIGINS. In a `CONVERT`, and in the listing that stays, they stay.
 *
 * @module services/accommodation-conversion/conversion-table-map
 */

/**
 * `moves`: they pass to the listing that stays, except the repeated ones. `ends`: they stop working,
 * and stay with their origin. `stays`: nothing touches them.
 */
export type ConversionTableFate = 'moves' | 'ends' | 'stays';

/** One table tied to a listing. */
export interface ConversionTableEntry {
    readonly table: string;
    /** The columns with the id of a listing. */
    readonly columns: readonly [string, ...string[]];
    readonly fate: ConversionTableFate;
    readonly why: string;
}

const entry = (
    table: string,
    column: string,
    fate: ConversionTableFate,
    why: string
): ConversionTableEntry => ({ table, columns: [column], fate, why });

const LISTING = 'accommodation_id';
const ENTITY = 'entity_id';
const STATS = 'Statistics are not added up (P-9).';
const RECORD = 'A record of what happened to the origin.';

/** {@link ConversionTableEntry} of each table, by name. */
export const CONVERSION_TABLE_MAP: readonly ConversionTableEntry[] = [
    entry('accommodation_calendar_export', LISTING, 'moves', 'To its unit, with the same token.'),
    entry('accommodation_calendar_sync', LISTING, 'moves', 'To its unit, still connected.'),
    entry('accommodation_common_area', LISTING, 'stays', 'A common listing has none.'),
    entry('accommodation_conversion', 'target_accommodation_id', 'stays', RECORD),
    entry('accommodation_conversion_source', LISTING, 'stays', RECORD),
    entry('accommodation_external_listings', LISTING, 'moves', 'If the platform is a new one.'),
    entry('accommodation_external_reputation', LISTING, 'moves', 'With its external listing.'),
    entry('accommodation_faqs', LISTING, 'moves', 'The questions that are not repeated.'),
    entry('accommodation_ia_data', LISTING, 'stays', 'Written about the texts, which stay.'),
    entry('accommodation_media', LISTING, 'moves', 'Where the plan says.'),
    entry('accommodation_occupancy', LISTING, 'moves', 'To its unit.'),
    entry('accommodation_reviews', LISTING, 'moves', 'The most recent of each person.'),
    entry('accommodation_unit', LISTING, 'stays', 'A common listing has none.'),
    entry('accommodation_unit_group', LISTING, 'stays', 'A common listing has none.'),
    entry('accommodation_video_asset', LISTING, 'stays', 'Videos do not pass.'),
    entry('account_claim_listing', 'listing_id', 'stays', RECORD),
    entry('addon_instance', 'target_id', 'stays', 'A live paid add-on stops the conversion.'),
    entry('ai_conversations', 'listing_entity_id', 'stays', 'Questions about the old listing.'),
    entry('audit_log_entries', 'target_id', 'stays', RECORD),
    entry('conversations', LISTING, 'moves', 'Joined when the person already wrote.'),
    entry('cutover_v6_deleted_listing', ENTITY, 'stays', RECORD),
    entry('domain_event', ENTITY, 'stays', RECORD),
    entry('entity_comments', ENTITY, 'stays', 'Listings receive no comments, only reviews.'),
    entry('entity_favorite_activity', ENTITY, 'stays', STATS),
    entry('entity_favorite_activity_monthly_rollups', ENTITY, 'stays', STATS),
    entry('entity_interaction_monthly_rollups', ENTITY, 'stays', STATS),
    entry('entity_interactions', ENTITY, 'stays', STATS),
    entry('entity_slug_history', ENTITY, 'moves', 'The old addresses lead to the listing.'),
    entry('entity_view_monthly_rollups', ENTITY, 'stays', STATS),
    entry('entity_views', ENTITY, 'stays', STATS),
    entry('fix_request', ENTITY, 'ends', 'Closed, with its event.'),
    entry('listing_preview_link', ENTITY, 'ends', 'Revoked.'),
    entry('location_exception_event', ENTITY, 'stays', 'Append-only. The end is one more row.'),
    entry('location_exception_request', ENTITY, 'ends', 'The pending one is closed.'),
    entry('newsletter_schedule_run_items', ENTITY, 'stays', RECORD),
    {
        table: 'owner_promotions',
        columns: [ENTITY, LISTING],
        fate: 'ends',
        why: 'Archived. One for every listing of the owner names none, and goes on.'
    },
    entry('posts', 'related_accommodation_id', 'moves', 'The notes of the blog.'),
    entry('qr_codes', ENTITY, 'moves', 'A repeated purpose only changes the address it opens.'),
    entry('r_accommodation_amenity', LISTING, 'moves', 'Where the plan says.'),
    entry('r_accommodation_feature', LISTING, 'moves', 'The ones the plan adds.'),
    entry('r_entity_tag', ENTITY, 'stays', 'Private labels the team put on the origin.'),
    entry('revalidation_log', ENTITY, 'stays', RECORD),
    entry('social_audit_log', ENTITY, 'stays', RECORD),
    entry('sponsorships', 'target_id', 'stays', 'Only events and posts are sponsored.'),
    entry('tourist_price_alerts', LISTING, 'moves', 'One per person, with the new base.'),
    entry('user_bookmarks', ENTITY, 'moves', 'One per person.')
];
