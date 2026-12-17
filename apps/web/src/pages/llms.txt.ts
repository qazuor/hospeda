/**
 * Dynamic llms.txt endpoint (https://llmstxt.org), generated from the public
 * API (HOS-3085).
 *
 * A curated, link-rich markdown map for LLM agents and AI assistants: the
 * organization, every indexable destination with its summary, the accommodation
 * type landings with their listing counts, the next upcoming events, the most
 * recent guides, and an Optional section pointing to the sitemap,
 * `/llms-full.txt` and the main sections. Spanish only: `/es/` is the canonical
 * locale (HOS-3081). robots.txt says "you may crawl"; this says "here is the map".
 *
 * Fail-closed: if any entity read fails the route answers 503 + `no-store`,
 * never a partial 200 the edge would cache. On a `HOSPEDA_NOINDEX_HOSTS` host
 * (staging) it answers the title only. Both behaviours, the caching and the
 * tags live in `lib/seo/llms-response.ts`, shared with `/llms-full.txt`.
 *
 * Lives as an endpoint (not a static file) because the body depends on the
 * requesting host and on live content.
 */

import type { APIRoute } from 'astro';
import { buildLlmsResponse } from '@/lib/seo/llms-response';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => buildLlmsResponse({ request, scope: 'index' });
