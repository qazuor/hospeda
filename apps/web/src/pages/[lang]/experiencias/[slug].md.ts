/**
 * @file experiencias/[slug].md.ts
 * @description Markdown twin of the experience detail page, for AI agents (HOS-962).
 * @route /{lang}/experiencias/{slug}.md
 *
 * Session-blind: reads no cookie and no visitor; the answer is the same for
 * everybody and is edge-cached under the entity's tags. Everything else (status
 * codes, noindex, cache headers, the allowlisted fields) is decided by
 * `serveEntityMarkdown`.
 */

import type { APIRoute } from 'astro';
import { experiencesApi } from '@/lib/api/endpoints';
import { serveEntityMarkdown } from '@/lib/markdown-export/markdown-response';
import { createListingFaqSupplement } from '@/lib/markdown-export/markdown-supplements';

export const prerender = false;

export const GET: APIRoute = ({ params, request }) =>
    serveEntityMarkdown({
        entityType: 'experience',
        lang: params.lang,
        slug: params.slug,
        request,
        fetchDetail: ({ slug }) => experiencesApi.getBySlug({ slug }),
        loadSupplement: createListingFaqSupplement({
            fetchFaqs: ({ id }) => experiencesApi.getFaqs({ id })
        })
    });
