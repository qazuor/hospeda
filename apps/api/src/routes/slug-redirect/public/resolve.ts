/**
 * Public retired-slug resolver (HOS-3080).
 *
 * `GET /api/v1/public/slug-redirects/resolve?entityType=&slug=` answers whether
 * a slug that a public detail page could not find was once the slug of an entity
 * that is still public, and if so what that entity's slug is NOW. The web detail
 * pages call it only after their own fetch came back not-found, and turn a hit
 * into a `301` to the current URL.
 *
 * - `200 { currentSlug }` — redirect to that slug. Always the entity's CURRENT
 *   slug, so a rename chain `a → b → c` resolves `a` to `c` in one hop.
 * - `404` — no redirect: the slug was never retired, the entity behind it is no
 *   longer public, or (rule 1) a current public entity owns the slug today.
 * - `400` — the query is malformed (unknown entity type, empty slug).
 *
 * Read with a GUEST actor, never the caller's: the answer must be the same for
 * every visitor, exactly like the `/slug/{slug}` detail routes it stands in for.
 *
 * Not in `PUBLIC_CACHE_ENDPOINTS`, deliberately: the lookup is one indexed row
 * plus the entity read, and an in-process cache entry here would keep sending
 * visitors to a slug after the entity was renamed again or unpublished until its
 * TTL ran out — the edge copy of the web redirect is already purgeable by tag.
 */
import {
    ServiceErrorCode,
    type SlugRedirectEntityTypeEnum,
    SlugRedirectResolveQuerySchema,
    SlugRedirectResolveResponseSchema
} from '@repo/schemas';
import { ServiceError, SlugRedirectService } from '@repo/service-core';
import type { Context } from 'hono';
import { createGuestActor } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createPublicRoute } from '../../../utils/route-factory';

/**
 * Created on first use rather than at module scope: every `apps/api` test that
 * boots the app imports this module, and a constructor touching `@repo/db` at
 * import time would make all of them depend on this route's model being mocked.
 */
let slugRedirectService: SlugRedirectService | undefined;

/** Returns the memoized resolver service. */
function getSlugRedirectService(): SlugRedirectService {
    slugRedirectService ??= new SlugRedirectService({ logger: apiLogger });
    return slugRedirectService;
}

/** The one not-found answer of this endpoint. */
const SLUG_REDIRECT_NOT_FOUND_MESSAGE = 'No redirect for this slug';

/**
 * GET /api/v1/public/slug-redirects/resolve
 */
export const publicResolveSlugRedirectRoute = createPublicRoute({
    method: 'get',
    path: '/resolve',
    summary: 'Resolve a retired slug',
    description:
        'Resolves a retired slug of an accommodation, destination, event, post, venue or experience to the entity’s current public slug. Answers 404 when there is nothing to redirect to.',
    tags: ['SlugRedirects'],
    requestQuery: SlugRedirectResolveQuerySchema.shape,
    responseSchema: SlugRedirectResolveResponseSchema,
    handler: async (
        _ctx: Context,
        _params: Record<string, unknown>,
        _body: unknown,
        query?: Record<string, unknown>
    ) => {
        const result = await getSlugRedirectService().resolve({
            actor: createGuestActor(),
            entityType: query?.entityType as SlugRedirectEntityTypeEnum,
            slug: query?.slug as string
        });

        // A genuine fault stays a fault: collapsing it into the 404 would turn a
        // broken database into a silent "no redirect" for every old URL.
        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        if (!result.data) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, SLUG_REDIRECT_NOT_FOUND_MESSAGE);
        }

        return result.data;
    },
    options: {
        customRateLimit: { requests: 100, windowMs: 60000 }
    }
});
