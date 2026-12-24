/**
 * @file listing-preview-headers.ts
 * @description Response headers of the listing preview route (HOS-354). Applied by
 * the middleware, which runs after everything the detail page declared.
 */

/** Matches `/{lang}/{section}/{slug}/preview/` of the three listing verticals. */
const LISTING_PREVIEW_PATH =
    /^\/(?:es|en|pt)\/(?:alojamientos|comer-y-salir|experiencias)\/[^/]+\/preview\/?$/;

/** Whether a path is the preview route of a listing. */
export function isListingPreviewPath({ path }: { readonly path: string }): boolean {
    return LISTING_PREVIEW_PATH.test(path);
}

/** Makes a response private, non-indexable and silent about its own URL. */
export function applyListingPreviewHeaders({ headers }: { readonly headers: Headers }): void {
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.delete('Cache-Tag');
}
