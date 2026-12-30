/**
 * @file media-usage.columns.ts
 * @description The columns that can keep a stored photo in use, and the ones that
 * look like one but never do. `media-usage.model.ts` reads the first list; the test
 * `media-usage-columns.test.ts` fails when a new column belongs to neither.
 */
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { accommodationMedia } from '../../schemas/accommodation/accommodation_media.dbschema.ts';
import { destinations } from '../../schemas/destination/destination.dbschema.ts';
import { events } from '../../schemas/event/event.dbschema.ts';
import { eventMedia } from '../../schemas/event/event_media.dbschema.ts';
import { eventOrganizers } from '../../schemas/event/event_organizer.dbschema.ts';
import { experienceMedia } from '../../schemas/experience/experience_media.dbschema.ts';
import { experienceGuides } from '../../schemas/experience/experience-guide.dbschema.ts';
import { partners } from '../../schemas/partner/partner.dbschema.ts';
import { posts } from '../../schemas/post/post.dbschema.ts';
import { postMedia } from '../../schemas/post/post_media.dbschema.ts';
import { postSponsors } from '../../schemas/post/post_sponsor.dbschema.ts';
import { sponsorships } from '../../schemas/sponsorship/sponsorship.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { venues } from '../../schemas/venue/venue.dbschema.ts';
import { venueMedia } from '../../schemas/venue/venue_media.dbschema.ts';
import { venueMenuItems } from '../../schemas/venue/venue_menu_item.dbschema.ts';

/** One table whose rows can point at a stored photo. */
export interface MediaUsageSource {
    readonly table: PgTable;
    readonly id: AnyPgColumn;
    /** Columns holding the provider public id itself. */
    readonly publicIds: readonly AnyPgColumn[];
    /** Text or JSON columns holding the photo URL, alone or inside a larger value. */
    readonly urls: readonly AnyPgColumn[];
    /**
     * Columns that must be NULL for the row to count. Only photo rows and guides have
     * them: neither has a way back once removed, and a photo row marked by a purge is
     * already condemned. Every other soft-deleted or archived row still counts, because
     * restoring it shows the photo again.
     */
    readonly releasedBy: readonly AnyPgColumn[];
}

/** Every place that keeps a stored photo in use. */
export const MEDIA_USAGE_SOURCES: readonly MediaUsageSource[] = [
    {
        table: accommodationMedia,
        id: accommodationMedia.id,
        publicIds: [accommodationMedia.publicId],
        urls: [accommodationMedia.url],
        releasedBy: [accommodationMedia.deletedAt, accommodationMedia.remoteDeletionPendingAt]
    },
    {
        table: venueMedia,
        id: venueMedia.id,
        publicIds: [venueMedia.publicId],
        urls: [venueMedia.url],
        releasedBy: [venueMedia.deletedAt, venueMedia.remoteDeletionPendingAt]
    },
    {
        table: experienceMedia,
        id: experienceMedia.id,
        publicIds: [experienceMedia.publicId],
        urls: [experienceMedia.url],
        releasedBy: [experienceMedia.deletedAt, experienceMedia.remoteDeletionPendingAt]
    },
    {
        table: eventMedia,
        id: eventMedia.id,
        publicIds: [eventMedia.publicId],
        urls: [eventMedia.url],
        releasedBy: [eventMedia.deletedAt]
    },
    {
        table: postMedia,
        id: postMedia.id,
        publicIds: [postMedia.publicId],
        urls: [postMedia.url],
        releasedBy: [postMedia.deletedAt]
    },
    {
        table: destinations,
        id: destinations.id,
        publicIds: [],
        urls: [destinations.media],
        releasedBy: []
    },
    {
        // The pre-HOS-390 blob: the favorites list still reads its thumbnail from here.
        table: events,
        id: events.id,
        publicIds: [],
        urls: [events.media],
        releasedBy: []
    },
    {
        table: posts,
        id: posts.id,
        publicIds: [],
        urls: [posts.media, posts.content, posts.contentI18n],
        releasedBy: []
    },
    {
        table: postSponsors,
        id: postSponsors.id,
        publicIds: [],
        urls: [postSponsors.logo],
        releasedBy: []
    },
    {
        table: eventOrganizers,
        id: eventOrganizers.id,
        publicIds: [],
        urls: [eventOrganizers.logo],
        releasedBy: []
    },
    {
        table: sponsorships,
        id: sponsorships.id,
        publicIds: [],
        urls: [sponsorships.logoUrl],
        releasedBy: []
    },
    {
        table: partners,
        id: partners.id,
        publicIds: [],
        urls: [partners.logoUrl, partners.pendingLogoUrl],
        releasedBy: []
    },
    {
        table: experienceGuides,
        id: experienceGuides.id,
        publicIds: [experienceGuides.photoPublicId],
        urls: [experienceGuides.photoUrl],
        releasedBy: [experienceGuides.deletedAt]
    },
    {
        table: venues,
        id: venues.id,
        publicIds: [venues.menuFilePublicId],
        urls: [venues.menuFileUrl, venues.menuUrl],
        releasedBy: []
    },
    {
        table: venueMenuItems,
        id: venueMenuItems.id,
        publicIds: [venueMenuItems.photoPublicId],
        urls: [venueMenuItems.photoUrl],
        releasedBy: []
    },
    {
        table: users,
        id: users.id,
        publicIds: [users.imagePublicId],
        urls: [users.image],
        releasedBy: []
    }
];

/** `table.column` names that look like a photo reference and never keep one in use. */
export const MEDIA_USAGE_EXCLUDED_COLUMNS: Readonly<Record<string, string>> = {
    'accommodation_video_asset.provider_public_id': 'Own video: a unique index, never a photo',
    'venue_video_asset.provider_public_id': 'Own video: a unique index, never a photo',
    'experience_video_asset.provider_public_id': 'Own video: a unique index, never a photo',
    'social_assets.cloudinary_public_id': 'Retired feature: no code reads or writes the table',
    'social_assets.cloudinary_url': 'Retired feature: no code reads or writes the table',
    'social_platform_formats.requires_media': 'Flag, not a reference',
    'users.image_caption': 'Text, not a reference',
    'venue_menu_items.photo_alt': 'Text, not a reference',
    'user_auth_identities.avatar_url': 'Avatar hosted by the external identity provider'
};
