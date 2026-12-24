/**
 * @file listing-preview-url.ts
 * @description Addresses of a listing preview link (HOS-354). Safe for the browser.
 */

import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** The verticals with a preview route. */
export type ListingPreviewVerticalSlug = 'accommodation' | 'venue' | 'experience';

/** Query parameter that carries the token. */
export const LISTING_PREVIEW_TOKEN_PARAM = 't';

const SECTION_BY_VERTICAL: Readonly<Record<ListingPreviewVerticalSlug, string>> = {
    accommodation: 'alojamientos',
    venue: 'comer-y-salir',
    experience: 'experiencias'
};

/** States in which a listing can be previewed; the API holds the same list. */
const PREVIEWABLE_STATUSES: readonly string[] = ['DRAFT', 'UNPUBLISHED_BY_BILLING', 'ARCHIVED'];

/** Whether the editor offers a preview link for a listing in this state. */
export function isPreviewableStatus({ status }: { readonly status: unknown }): boolean {
    return typeof status === 'string' && PREVIEWABLE_STATUSES.includes(status);
}

/** Path of a listing's public page. */
export function buildListingPath(args: {
    readonly vertical: ListingPreviewVerticalSlug;
    readonly locale: SupportedLocale;
    readonly slug: string;
}): string {
    return buildUrl({
        locale: args.locale,
        path: `${SECTION_BY_VERTICAL[args.vertical]}/${args.slug}`
    });
}

/**
 * Builds the shareable address of a preview link. It ends in `/preview/`, which is what
 * the Cloudflare cache rules exclude.
 *
 * @param args.origin - Origin of the site, without a trailing slash.
 * @param args.token - The raw token, only known right after issuing it.
 */
export function buildListingPreviewUrl(args: {
    readonly origin: string;
    readonly vertical: ListingPreviewVerticalSlug;
    readonly locale: SupportedLocale;
    readonly slug: string;
    readonly token: string;
}): string {
    const path = buildListingPath(args).replace(/\/$/, '');
    return `${args.origin}${path}/preview/?${LISTING_PREVIEW_TOKEN_PARAM}=${args.token}`;
}
