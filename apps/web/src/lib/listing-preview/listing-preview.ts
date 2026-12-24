/**
 * @file listing-preview.ts
 * @description The web side of a listing preview link (HOS-354 §6.8).
 *
 * `/{lang}/{section}/{slug}/preview/?t=<token>` validates the link against the API,
 * stores the unpublished listing in `Astro.locals.listingPreview` and rewrites to the
 * real detail page, which reads the listing from there instead of fetching it. The
 * preview therefore IS the public page: there is no second copy to keep in sync.
 */

import type { ListingPreviewView } from '@repo/schemas';
import type { APIContext } from 'astro';
import { listingPreviewApi } from '@/lib/api/endpoints-listing-preview';
import type { ApiResult } from '@/lib/api/types';
import {
    buildListingPath,
    LISTING_PREVIEW_TOKEN_PARAM,
    type ListingPreviewVerticalSlug
} from './listing-preview-url';

/** The API answer for a listing that is still unpublished. */
export type ListingPreviewData = Extract<ListingPreviewView, { status: 'preview' }>;

/**
 * Answers the preview route of one vertical.
 *
 * @param args.context - The `Astro` global of the route.
 * @param args.vertical - The vertical the route belongs to.
 * @returns The real detail page in preview mode, a redirect to the public page when the
 *   listing was already published, one body-less 404 for every kind of dead link,
 *   or 503 when the API could not answer.
 */
export async function renderListingPreview(args: {
    readonly context: Pick<APIContext, 'locals' | 'url' | 'rewrite' | 'redirect'>;
    readonly vertical: ListingPreviewVerticalSlug;
}): Promise<Response> {
    const { context, vertical } = args;
    const { locale } = context.locals;
    const token = context.url.searchParams.get(LISTING_PREVIEW_TOKEN_PARAM);
    if (!token) return new Response(null, { status: 404 });
    const result = await listingPreviewApi.view({ token });
    if (!result.ok) {
        // Only the API's own refusal means a dead link. Any other failure is temporary:
        // calling it dead would make the reader ask for a new link, which voids this one.
        const isDead = result.error.status === 404 || result.error.status === 400;
        return new Response(null, { status: isDead ? 404 : 503 });
    }
    if (result.data.vertical !== vertical) return new Response(null, { status: 404 });
    // The listing's own slug, not the one in the URL: it may have been renamed since.
    const path = buildListingPath({ vertical, locale, slug: result.data.slug });
    if (result.data.status === 'published') return context.redirect(path, 302);
    context.locals.listingPreview = result.data;
    return context.rewrite(path);
}

/**
 * The detail page's main read: the previewed listing when there is one, the public API
 * otherwise.
 *
 * @param args.locals - `Astro.locals`.
 * @param args.vertical - The page's vertical.
 * @param args.read - The page's public read, not called in a preview.
 */
export async function readDetailOrPreview<T>(args: {
    readonly locals: App.Locals;
    readonly vertical: ListingPreviewVerticalSlug;
    readonly read: () => Promise<ApiResult<T>>;
}): Promise<ApiResult<T>> {
    const preview = args.locals.listingPreview;
    if (preview === undefined || preview.vertical !== args.vertical) return args.read();
    return { ok: true, data: preview.listing as T };
}
