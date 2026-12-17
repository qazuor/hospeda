/**
 * @file publicaciones/[slug].md.ts
 * @description Markdown twin of the post detail page, for AI agents (HOS-962).
 * @route /{lang}/publicaciones/{slug}.md
 *
 * Session-blind: reads no cookie and no visitor; the answer is the same for
 * everybody and is edge-cached under the entity's tags. Everything else (status
 * codes, noindex, cache headers, the allowlisted fields) is decided by
 * `serveEntityMarkdown`.
 */

import type { APIRoute } from 'astro';
import { postsApi } from '@/lib/api/endpoints';
import { serveEntityMarkdown } from '@/lib/markdown-export/markdown-response';

export const prerender = false;

export const GET: APIRoute = ({ params, request }) =>
    serveEntityMarkdown({
        entityType: 'post',
        lang: params.lang,
        slug: params.slug,
        request,
        fetchDetail: ({ slug }) => postsApi.getBySlug({ slug })
    });
