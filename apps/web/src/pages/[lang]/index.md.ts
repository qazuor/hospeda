/**
 * @file [lang]/index.md.ts
 * @description Markdown twin of the locale home, for AI agents (HOS-3146).
 * @route /{lang}/index.md
 *
 * Reached directly, or through the `303` the middleware answers on `/{lang}/`
 * to a request that prefers `text/markdown` (see `markdown-routes.ts`).
 * Session-blind: reads no cookie and no visitor; the document is built from
 * i18n copy only and is edge-cached under `site-config`. Everything else is
 * decided by `serveHomeMarkdown`.
 */

import type { APIRoute } from 'astro';
import { getSiteUrl } from '@/lib/env';
import { serveHomeMarkdown } from '@/lib/markdown-export/site-markdown';

export const prerender = false;

export const GET: APIRoute = ({ params }) =>
    serveHomeMarkdown({ lang: params.lang, siteUrl: getSiteUrl() });
