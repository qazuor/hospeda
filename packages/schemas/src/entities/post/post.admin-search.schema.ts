/**
 * Admin Search Schema for Posts
 *
 * Extends the base admin search schema with post-specific filters
 * for use in admin list endpoints.
 */
import { z } from 'zod';
import { AdminSearchBaseSchema } from '../../common/admin-search.schema.js';
import { createBooleanQueryParam } from '../../common/boolean-params.js';
import { ModerationStatusEnumSchema, PostCategoryEnumSchema } from '../../enums/index.js';

/**
 * Admin search schema for posts.
 * Extends base admin search with post-specific filters.
 *
 * @example
 * ```ts
 * const params = PostAdminSearchSchema.parse({
 *   page: 1,
 *   category: 'EVENTS',
 *   isFeatured: true,
 *   isNews: true
 * });
 * ```
 */
export const PostAdminSearchSchema = AdminSearchBaseSchema.extend({
    moderationState: ModerationStatusEnumSchema.optional(),
    /** Filter by post category */
    category: PostCategoryEnumSchema.optional().describe('Filter by post category'),

    /** Filter by author UUID */
    authorId: z
        .string()
        .uuid({ message: 'zodError.admin.search.post.authorId.uuid' })
        .optional()
        .describe('Filter by author'),

    /** Filter featured posts */
    isFeatured: createBooleanQueryParam('Filter by featured status'),

    /** Filter news posts */
    isNews: createBooleanQueryParam('Filter news posts'),

    /** Filter by related accommodation UUID */
    relatedAccommodationId: z
        .string()
        .uuid({ message: 'zodError.admin.search.post.relatedAccommodationId.uuid' })
        .optional()
        .describe('Filter by related accommodation'),

    /** Filter by related destination UUID */
    relatedDestinationId: z
        .string()
        .uuid({ message: 'zodError.admin.search.post.relatedDestinationId.uuid' })
        .optional()
        .describe('Filter by related destination'),

    /** Filter by featured in website status */
    isFeaturedInWebsite: createBooleanQueryParam('Filter by featured in website status')
});

/**
 * Type inferred from {@link PostAdminSearchSchema}.
 * Represents the validated admin search parameters for posts.
 */
export type PostAdminSearch = z.infer<typeof PostAdminSearchSchema>;
