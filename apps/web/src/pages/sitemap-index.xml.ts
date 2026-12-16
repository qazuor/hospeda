import type { APIRoute } from 'astro';
import { getSiteUrl } from '../lib/env';
import { buildCanonicalUrl } from '../lib/seo/canonical-url';
import { ENTITY_SITEMAP_KINDS } from '../lib/seo/entity-sitemaps';
import {
    buildSitemapIndexDocument,
    getSitemapResponseHeaders,
    sitemapUnavailable
} from '../lib/seo/sitemap-xml';

export const prerender = false;

/** The stable discovery URL declared in robots.txt. */
export const GET: APIRoute = () => {
    try {
        const siteUrl = getSiteUrl();
        const paths = [
            '/sitemap-static.xml',
            ...ENTITY_SITEMAP_KINDS.map((kind) => `/sitemap-${kind}.xml`)
        ];
        return new Response(
            buildSitemapIndexDocument({
                locations: paths.map((path) => buildCanonicalUrl({ path, siteUrl }))
            }),
            { headers: getSitemapResponseHeaders() }
        );
    } catch {
        return sitemapUnavailable();
    }
};
