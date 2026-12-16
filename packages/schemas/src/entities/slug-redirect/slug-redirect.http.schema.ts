import { z } from 'zod';
import { SlugRedirectEntityTypeEnumSchema } from '../../enums/slug-redirect-entity-type.schema.js';

/**
 * Upper bound on a slug the resolver accepts. Matches the `max(255)` the public
 * `/slug/{slug}` detail routes already enforce, so a slug that could never have
 * been a detail URL is rejected before it reaches the database.
 */
export const SLUG_REDIRECT_MAX_SLUG_LENGTH = 255;

/**
 * Query string of `GET /api/v1/public/slug-redirects/resolve` (HOS-3080).
 *
 * - `entityType` — which detail page the slug was requested on.
 * - `slug` — the slug that page could not find.
 */
export const SlugRedirectResolveQuerySchema = z.object({
    entityType: SlugRedirectEntityTypeEnumSchema,
    slug: z
        .string()
        .trim()
        .min(1)
        .max(SLUG_REDIRECT_MAX_SLUG_LENGTH)
        .describe('The retired slug the public detail page could not resolve')
});
export type SlugRedirectResolveQuery = z.infer<typeof SlugRedirectResolveQuerySchema>;

/**
 * Successful answer of the slug redirect resolver (HOS-3080).
 *
 * `currentSlug` is ALWAYS the entity's slug as it stands now — never the next
 * link of a rename chain — so `a → b → c` resolves `a` straight to `c` and the
 * public page redirects in one hop. `entityId` lets the web tag a cached 301
 * with the entity it points at, so any later write to that entity (another
 * rename, an unpublish) evicts the redirect.
 */
export const SlugRedirectResolveResponseSchema = z.object({
    currentSlug: z.string().min(1).describe('The entity’s current public slug'),
    entityId: z
        .string()
        .uuid()
        .describe(
            'Id of the entity the slug redirects to, so a cached redirect is purge-addressable'
        )
});
export type SlugRedirectResolveResponse = z.infer<typeof SlugRedirectResolveResponseSchema>;
