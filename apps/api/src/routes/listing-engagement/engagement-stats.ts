/**
 * Owner-only engagement metrics of one listing (HOS-2187): contact attempts per
 * channel and favorites.
 *
 * ```
 * GET /api/v1/protected/accommodations/{id}/stats
 * GET /api/v1/protected/experiences/{id}/stats
 * GET /api/v1/protected/venues/{id}/engagement
 * ```
 *
 * (The venue route `GET /venues/{id}/stats` predates this and keeps its legacy
 * fields; the owner panel reads the venue's contact and favorite numbers from
 * `/engagement`, the same reader as the other verticals and the MCP tool.)
 * One shared base so the three verticals cannot drift: same capability, same
 * reader, same window rules.
 *
 * Gate: `view_advanced_stats` of the listing's vertical, like the venue route
 * and the MCP tool. Capture itself never depends on the owner's plan, so a plan
 * upgrade shows the history that was already recorded. A listing owned by
 * somebody else answers 404 before anything is read.
 *
 * @module routes/listing-engagement/engagement-stats
 */

import {
    ListingEngagementStatsSchema,
    type ListingEngagementWindow,
    ListingEngagementWindowSchema,
    type VerticalEnum
} from '@repo/schemas';
import { ListingEngagementService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../utils/actor';
import { apiLogger } from '../../utils/logger';

const engagementService = new ListingEngagementService({ logger: apiLogger });

/** Verticals the shared reader serves. */
type EngagementRouteVertical =
    | typeof VerticalEnum.ACCOMMODATION
    | typeof VerticalEnum.EXPERIENCE
    | typeof VerticalEnum.VENUE;

/**
 * Everything of an engagement route EXCEPT its `listingAccess`.
 *
 * `listingAccess.vertical` must be written as a literal `VerticalEnum.X` at each
 * route (the G2 guard `check-vertical-context` refuses a computed vertical), so
 * the per-vertical files declare it and spread this for the rest. One definition
 * of the contract, three literal access declarations.
 *
 * @param input.vertical - Vertical the handler reads the engagement of.
 * @param input.tag - OpenAPI tag of the vertical's router.
 * @param input.path - Route path. `/{id}/stats` by default; the venue serves it at
 *   `/{id}/engagement` because its `/{id}/stats` is the older HOS-2261 route.
 */
export function engagementRouteBase(input: {
    readonly vertical: EngagementRouteVertical;
    readonly tag: string;
    readonly path?: '/{id}/stats' | '/{id}/engagement';
}) {
    return {
        method: 'get',
        emailUnverifiedOperation: 'READ_OWN',
        path: input.path ?? '/{id}/stats',
        summary: 'Get contact and favorite metrics for one listing',
        description:
            'Returns contact attempts per channel (with a daily breakdown) and favorites (current saves plus period activity) for one owned listing over a rolling window. Contact counts are taps, not proof of contact. Days before measurement began are null, not zero.',
        tags: [input.tag] as string[],
        requestParams: {
            id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
        },
        requestQuery: {
            window: ListingEngagementWindowSchema.default('30d')
        },
        responseSchema: ListingEngagementStatsSchema,
        handler: async (
            ctx: Context,
            params: Record<string, unknown>,
            _body: unknown,
            query: Record<string, unknown> = {}
        ) => {
            const actor = getActorFromContext(ctx);
            const window = query.window as ListingEngagementWindow;
            const engagement = await engagementService.getForOwner({
                ownerUserId: actor.id,
                vertical: input.vertical,
                listingId: params.id as string,
                window
            });
            return { window, engagement };
        },
        options: {
            customRateLimit: { requests: 30, windowMs: 60_000 }
        }
    } as const;
}

/** Capability every engagement route requires of its vertical. */
export const ENGAGEMENT_CAPABILITIES = ['view_advanced_stats'] as const;
