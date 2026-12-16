import { relations } from 'drizzle-orm';
import { pgTable } from 'drizzle-orm/pg-core';
import {
    listingVideoAssetColumns,
    listingVideoAssetIndexes
} from '../listing/listing-video-asset-columns.ts';
import { venues } from './venue.dbschema.ts';

/**
 * `venue_video_asset` — an own MP4 uploaded to a venue listing (HOS-3066).
 *
 * Same columns, invariants and indexes as `accommodation_video_asset` (HOS-2033): at most
 * ONE live row per venue, the slot reserved BEFORE the provider is called, `deleted_at`
 * hides at once and `provider_deletion_*` tracks the provider removal. See
 * `listingVideoAssetColumns`.
 */
export const venueVideoAssets = pgTable(
    'venue_video_asset',
    listingVideoAssetColumns({ listingColumn: 'venue_id', listingRef: () => venues.id }),
    (table) => listingVideoAssetIndexes({ tableName: 'venue_video_asset', table })
);

/** Relations: each asset belongs to one venue. */
export const venueVideoAssetRelations = relations(venueVideoAssets, ({ one }) => ({
    venue: one(venues, {
        fields: [venueVideoAssets.listingId],
        references: [venues.id]
    })
}));

/** SELECT row type of `venue_video_asset`. */
export type SelectVenueVideoAsset = typeof venueVideoAssets.$inferSelect;

/** INSERT row type of `venue_video_asset`. */
export type InsertVenueVideoAsset = typeof venueVideoAssets.$inferInsert;
