import type { APIRoute } from 'astro';
import { renderEntitySitemap } from '../lib/seo/entity-sitemaps';

export const prerender = false;

/** Compatibility URL for crawlers that previously submitted the aggregate directly. */
export const GET: APIRoute = () => renderEntitySitemap();
