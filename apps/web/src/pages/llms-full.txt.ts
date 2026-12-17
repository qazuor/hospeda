/**
 * Dynamic llms-full.txt endpoint (https://llmstxt.org), generated from the
 * public API (HOS-3085).
 *
 * The long companion of `/llms.txt`: the summary of EVERY public, indexable
 * entity — destinations, accommodations, events, guides, places to eat and go
 * out, and experiences — grouped by kind, each with its absolute `/es/` URL.
 *
 * Same contract as `/llms.txt` (see `lib/seo/llms-response.ts`): 503 +
 * `no-store` when any read fails, title only on noindex hosts, and a
 * collection tag per listed kind so publishing or unpublishing any entity
 * purges it.
 */

import type { APIRoute } from 'astro';
import { buildLlmsResponse } from '@/lib/seo/llms-response';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => buildLlmsResponse({ request, scope: 'full' });
