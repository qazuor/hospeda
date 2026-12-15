import { relations, sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { ModerationStatusPgEnum } from '../enums.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { experienceReviews } from './experience_review.dbschema.ts';

/**
 * Experience review replies table (HOS-2707).
 *
 * The owner's single, editable answer to a review of their experience. Mirrors
 * `accommodation_review_replies` (HOS-2199): one LIVE reply per review is
 * enforced by a partial UNIQUE index over `review_id WHERE deleted_at IS NULL`,
 * so a soft-deleted reply frees the slot and stays as history.
 *
 * The reply defaults to `APPROVED`: it publishes at once and only drops to
 * `PENDING` when the automatic content filter flags the text. An admin can hide
 * it afterwards (`REJECTED`). (The REVIEW itself is born `PENDING`; a reply can
 * only be written once the review is public.)
 */
export const experienceReviewReplies = pgTable(
    'experience_review_replies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The review being answered. */
        reviewId: uuid('review_id')
            .notNull()
            .references(() => experienceReviews.id, { onDelete: 'cascade' }),
        /** The owner who wrote the reply, frozen at writing time. */
        authorUserId: uuid('author_user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        /** 1..1000 chars, enforced by Zod. */
        content: text('content').notNull(),
        moderationState: ModerationStatusPgEnum('moderation_state').notNull().default('APPROVED'),
        moderatedById: uuid('moderated_by_id').references(() => users.id, {
            onDelete: 'set null'
        }),
        moderatedAt: timestamp('moderated_at', { withTimezone: true }),
        moderationReason: text('moderation_reason'),
        /** Set on the first edit; null while the reply is as first written. */
        editedAt: timestamp('edited_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        experienceReviewReplies_reviewId_live_uniq: uniqueIndex(
            'experienceReviewReplies_reviewId_live_uniq'
        )
            .on(table.reviewId)
            .where(sql`${table.deletedAt} IS NULL`),
        experienceReviewReplies_moderationState_idx: index(
            'experienceReviewReplies_moderationState_idx'
        ).on(table.moderationState)
    })
);

export const experienceReviewRepliesRelations = relations(experienceReviewReplies, ({ one }) => ({
    review: one(experienceReviews, {
        fields: [experienceReviewReplies.reviewId],
        references: [experienceReviews.id]
    }),
    author: one(users, {
        fields: [experienceReviewReplies.authorUserId],
        references: [users.id],
        relationName: 'experienceReviewReplyAuthor'
    }),
    moderatedBy: one(users, {
        fields: [experienceReviewReplies.moderatedById],
        references: [users.id],
        relationName: 'experienceReviewReplyModerator'
    })
}));

/** Drizzle-inferred SELECT type for experience_review_replies rows. */
export type SelectExperienceReviewReply = typeof experienceReviewReplies.$inferSelect;

/** Drizzle-inferred INSERT type for experience_review_replies rows. */
export type InsertExperienceReviewReply = typeof experienceReviewReplies.$inferInsert;
