import { relations } from 'drizzle-orm';
import { pgTable } from 'drizzle-orm/pg-core';
import {
    listingVideoAssetColumns,
    listingVideoAssetIndexes
} from '../listing/listing-video-asset-columns.ts';
import { experiences } from './experiences.dbschema.ts';

/**
 * `experience_video_asset` — an own MP4 uploaded to an experience listing (HOS-3066).
 *
 * Same columns, invariants and indexes as `accommodation_video_asset` (HOS-2033): at most
 * ONE live row per experience, the slot reserved BEFORE the provider is called,
 * `deleted_at` hides at once and `provider_deletion_*` tracks the provider removal. See
 * `listingVideoAssetColumns`.
 */
export const experienceVideoAssets = pgTable(
    'experience_video_asset',
    listingVideoAssetColumns({
        listingColumn: 'experience_id',
        listingRef: () => experiences.id
    }),
    (table) => listingVideoAssetIndexes({ tableName: 'experience_video_asset', table })
);

/** Relations: each asset belongs to one experience. */
export const experienceVideoAssetRelations = relations(experienceVideoAssets, ({ one }) => ({
    experience: one(experiences, {
        fields: [experienceVideoAssets.listingId],
        references: [experiences.id]
    })
}));

/** SELECT row type of `experience_video_asset`. */
export type SelectExperienceVideoAsset = typeof experienceVideoAssets.$inferSelect;

/** INSERT row type of `experience_video_asset`. */
export type InsertExperienceVideoAsset = typeof experienceVideoAssets.$inferInsert;
