/**
 * @file llms-response.ts
 * @description The HTTP side shared by `/llms.txt` and `/llms-full.txt`
 * (HOS-3085): host policy, caching and the fail-closed 503.
 *
 * Both routes bypass middleware (the `.txt` extension short-circuits
 * `isStaticAssetRoute`), so each response carries its own `Cache-Control` and
 * `Cache-Tag` through `buildStaticCacheHeaders`, which namespaces the tags and
 * demotes the response to `private` when it cannot (HOS-369 W1-1/W1-2).
 *
 * TAGS: `site-config` (organization facts and section links live in code and
 * platform settings) plus the COLLECTION tag of all six public kinds
 * ({@link LLMS_CACHE_TAGS}). A content write purges its collection tag (HOS-424), so publishing or
 * unpublishing any listed entity evicts the file. TTL comes from the `catalog`
 * class: a collection purge is exactly what invalidates these files.
 */

import { CACHE_TAG_COLLECTIONS, CACHE_TAG_SITE_CONFIG } from '@repo/cache-tags';
import { resolveCacheableControl } from '../cache/cache-classes';
import { buildStaticCacheHeaders, type CacheTagList } from '../cache/response-cache';
import { getApiUrl, getNoindexHosts, getSiteUrl } from '../env';
import { webLogger } from '../logger';
import { parseNoindexHosts } from '../noindex-hosts';
import { type LlmsCatalog, type LlmsCatalogScope, loadLlmsCatalog } from './llms-catalog';
import { renderLlmsFull, renderLlmsIndex, renderLlmsUnavailable } from './llms-markdown';

const TEXT_CONTENT_TYPE = 'text/plain; charset=utf-8';

/** Seconds a client is asked to wait before retrying a 503. */
const RETRY_AFTER_SECONDS = 300;

/**
 * Tags of BOTH files: `site-config` plus all six collection tags.
 *
 * One list for both on purpose. `llms.txt` does not enumerate venues or
 * experiences, but it links their sections and points to `llms-full.txt`, and
 * the requirement is that publishing or unpublishing ANY public entity purges
 * both files. A per-file list is how the index once missed two collections.
 * `test/lib/seo/llms-purge-cross-check.test.ts` checks every collection's
 * emitted purge tags against this list.
 */
export const LLMS_CACHE_TAGS: CacheTagList = [
    CACHE_TAG_SITE_CONFIG,
    CACHE_TAG_COLLECTIONS.destination,
    CACHE_TAG_COLLECTIONS.accommodation,
    CACHE_TAG_COLLECTIONS.event,
    CACHE_TAG_COLLECTIONS.post,
    CACHE_TAG_COLLECTIONS.venue,
    CACHE_TAG_COLLECTIONS.experience
];

/**
 * The 503 both routes answer when the catalog cannot be read. `no-store` and no
 * `Cache-Tag`: nothing may keep it, so there is nothing to purge.
 *
 * @returns A plain-text 503 response.
 */
export function buildLlmsUnavailableResponse(): Response {
    return new Response(renderLlmsUnavailable(), {
        status: 503,
        headers: {
            'Content-Type': TEXT_CONTENT_TYPE,
            'Cache-Control': 'no-store',
            'Retry-After': String(RETRY_AFTER_SECONDS)
        }
    });
}

/**
 * Builds the response of `/llms.txt` or `/llms-full.txt`.
 *
 * On a `HOSPEDA_NOINDEX_HOSTS` host (staging) it answers the title only, with
 * `X-Robots-Tag: noindex, nofollow` and without reading the API, so the
 * staging catalog is never exposed. Elsewhere it loads the catalog and answers
 * 200, or 503 + `no-store` when ANY entity read fails — never a partial file.
 *
 * @param params.request - The incoming request (only `host` is read).
 * @param params.scope - `index` for `llms.txt`, `full` for `llms-full.txt`.
 * @param params.now - Reference instant for "upcoming" (default: now).
 * @returns The response.
 */
export async function buildLlmsResponse({
    request,
    scope,
    now = new Date()
}: {
    readonly request: Request;
    readonly scope: LlmsCatalogScope;
    readonly now?: Date;
}): Promise<Response> {
    const host = (request.headers.get('host') ?? '').toLowerCase();
    if (parseNoindexHosts(getNoindexHosts()).includes(host)) {
        return new Response('# Hospeda\n', {
            status: 200,
            headers: {
                'Content-Type': TEXT_CONTENT_TYPE,
                ...buildStaticCacheHeaders({
                    cacheControl: resolveCacheableControl({ cacheClass: 'static' }),
                    tags: [CACHE_TAG_SITE_CONFIG]
                }),
                'X-Robots-Tag': 'noindex, nofollow'
            }
        });
    }

    let catalog: LlmsCatalog;
    let siteUrl: string;
    try {
        siteUrl = getSiteUrl();
        catalog = await loadLlmsCatalog({ apiUrl: getApiUrl().replace(/\/$/, ''), scope });
    } catch (error) {
        webLogger.warn(`[llms] ${scope} unavailable; answering 503`, {
            reason: error instanceof Error ? error.message : String(error)
        });
        return buildLlmsUnavailableResponse();
    }

    const body =
        scope === 'full'
            ? renderLlmsFull({ catalog, siteUrl })
            : renderLlmsIndex({ catalog, siteUrl, now });

    return new Response(body, {
        status: 200,
        headers: {
            'Content-Type': TEXT_CONTENT_TYPE,
            ...buildStaticCacheHeaders({
                cacheControl: resolveCacheableControl({ cacheClass: 'catalog' }),
                tags: LLMS_CACHE_TAGS
            })
        }
    });
}
