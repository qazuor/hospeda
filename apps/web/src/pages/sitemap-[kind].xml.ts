import type { APIRoute } from 'astro';
import { renderEntitySitemap } from '../lib/seo/entity-sitemaps';

export const prerender = false;

/** Serve exactly the entity family named in the sitemap index. */
export const GET: APIRoute = ({ params }) => renderEntitySitemap({ kind: params.kind ?? '' });
