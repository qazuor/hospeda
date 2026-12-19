/**
 * @file destinos/[slug].md.ts
 * @description Markdown twin of the destination detail page, for AI agents (HOS-962).
 * @route /{lang}/destinos/{slug}.md
 *
 * Session-blind: reads no cookie and no visitor; the answer is the same for
 * everybody and is edge-cached under the entity's tags. Everything else (status
 * codes, noindex, cache headers, the allowlisted fields) is decided by
 * `serveEntityMarkdown`.
 */

import type { APIRoute } from 'astro';
import { accommodationsApi, destinationsApi, eventsApi } from '@/lib/api/endpoints';
import { serveEntityMarkdown } from '@/lib/markdown-export/markdown-response';
import { createDestinationSupplement } from '@/lib/markdown-export/markdown-supplements';

export const prerender = false;

export const GET: APIRoute = ({ params, request }) =>
    serveEntityMarkdown({
        entityType: 'destination',
        lang: params.lang,
        slug: params.slug,
        request,
        fetchDetail: ({ slug }) => destinationsApi.getBySlug({ slug }),
        loadSupplement: createDestinationSupplement({
            fetchers: {
                // The same reads, with the same arguments, as the page.
                getAccommodations: ({ destinationId }) =>
                    accommodationsApi.getByDestination({ destinationId }),
                listEvents: ({ destinationId }) => eventsApi.list({ pageSize: 3, destinationId }),
                getStats: ({ id }) => destinationsApi.getStats({ id }),
                // HOS-3154: a department's child cities, the read its page makes.
                listDepartmentCities: ({ ancestorId }) =>
                    destinationsApi.list({
                        ancestorId,
                        destinationType: 'CITY',
                        includeEventCount: true,
                        pageSize: 100
                    })
            }
        })
    });
