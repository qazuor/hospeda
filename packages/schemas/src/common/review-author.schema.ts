import { z } from 'zod';

/**
 * The author of a review as any anonymous visitor may see it: the public display
 * name and the avatar, nothing else (no id, no email, no full surname).
 *
 * @example
 * ```ts
 * PublicReviewAuthorSchema.parse({ name: 'Ana P.', image: null });
 * ```
 */
export const PublicReviewAuthorSchema = z.object({
    name: z.string().nullable(),
    image: z.string().nullable()
});

/** Public author of a review. */
export type PublicReviewAuthor = z.infer<typeof PublicReviewAuthorSchema>;
