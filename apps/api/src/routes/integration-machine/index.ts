/**
 * Machine tier of outbound integrations, `/api/v1/integrations/*` (HOS-2780 spec
 * 7.9, contract v1). Authenticated by the client key
 * (`x-hospeda-integration-key`), never a session; each route needs its scope.
 *
 * Bodies follow the contract exactly (`{ events, nextAfter, hasMore }` and the
 * catalog object), NOT the `{ success, data }` envelope of the other tiers: the
 * handlers return a raw `Response`. Errors keep the standard error envelope.
 *
 * Mounted at `/api/v1/integrations/events` and `/api/v1/integrations/catalog`.
 * The folder is not `routes/integrations/`, which holds the unrelated MercadoLibre
 * OAuth admin flow.
 *
 * @module routes/integration-machine
 */

import type { SelectIntegrationClient } from '@repo/db';
import {
    IntegrationCatalogSchema,
    IntegrationFeedQuerySchema,
    IntegrationFeedResponseSchema
} from '@repo/schemas';
import { readIntegrationFeed } from '@repo/service-core';
import {
    integrationClientAuth,
    integrationClientRateLimit
} from '../../middlewares/integration-client-auth';
import { createCRUDRoute } from '../../utils/route-factory';
import { buildIntegrationCatalog, ifNoneMatchMatches } from './integration-catalog';

/**
 * A contract body as a raw JSON response. `c.json` is NOT used: the global
 * response formatter overrides it to add the `{ success, data }` envelope, which the
 * contract does not have.
 */
function contractJson(body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
    });
}

/**
 * GET /api/v1/integrations/events — the pull feed: non-quarantined events of the
 * client's subscribed types with `seq > after`, ascending.
 */
export const integrationEventsRoute = createCRUDRoute({
    method: 'get',
    path: '/',
    summary: 'Integration event feed',
    description:
        'Pull feed of outbound integration events (contract v1). Only the calling client subscribed types, never quarantined events, `seq > after` ascending, `limit` 1..500 (default 200). Authenticated by `x-hospeda-integration-key`, scope `events:read`.',
    tags: ['Integrations - Machine'],
    requestQuery: IntegrationFeedQuerySchema.shape,
    responseSchema: IntegrationFeedResponseSchema,
    handler: async (c, _params, _body, query) => {
        const client: SelectIntegrationClient | undefined = c.get('integrationClient');
        if (!client) throw new Error('integrationClientAuth did not run');
        const feedQuery = IntegrationFeedQuerySchema.parse(query ?? {});
        const page = await readIntegrationFeed({ eventTypes: client.eventTypes, query: feedQuery });
        return contractJson(page);
    },
    options: {
        skipAuth: true,
        middlewares: [integrationClientAuth({ scope: 'events:read' }), integrationClientRateLimit]
    }
});

/**
 * GET /api/v1/integrations/catalog — sellable current plans per vertical and
 * sellable addons, with an ETag over the content and 304 on `If-None-Match`.
 */
export const integrationCatalogRoute = createCRUDRoute({
    method: 'get',
    path: '/',
    summary: 'Integration plan and price catalog',
    description:
        'Sellable, current plans per vertical (empty `plans` when a vertical sells nothing, `trialDays` null for partner) and sellable addons (contract v1). `ETag` is the SHA-256 of the body without `generatedAt`; a matching `If-None-Match` answers 304. Authenticated by `x-hospeda-integration-key`, scope `catalog:read`.',
    tags: ['Integrations - Machine'],
    responseSchema: IntegrationCatalogSchema,
    handler: async (c) => {
        const { catalog, etag } = await buildIntegrationCatalog({ now: new Date() });
        if (ifNoneMatchMatches({ header: c.req.header('if-none-match'), etag })) {
            return new Response(null, { status: 304, headers: { ETag: etag } });
        }
        return contractJson(catalog, { ETag: etag, 'Cache-Control': 'private, no-cache' });
    },
    options: {
        skipAuth: true,
        middlewares: [integrationClientAuth({ scope: 'catalog:read' }), integrationClientRateLimit]
    }
});
