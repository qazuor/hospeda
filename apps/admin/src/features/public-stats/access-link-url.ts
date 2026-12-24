/**
 * Builds the link a prospective client opens (HOS-3217 F2). The token rides in
 * the URL FRAGMENT (`#acceso=`), never the query: a fragment is not sent to the
 * server, the CDN or any Referer, so it stays out of access logs. The page strips
 * it from the address bar on load.
 */

/** Page languages the link can open in. */
export const ACCESS_LINK_LOCALES = ['es', 'en', 'pt'] as const;

/** One of {@link ACCESS_LINK_LOCALES}. */
export type AccessLinkLocale = (typeof ACCESS_LINK_LOCALES)[number];

/**
 * @param input.siteUrl - Public site origin (may carry a trailing slash)
 * @param input.locale - Page language
 * @param input.token - Raw access token
 * @returns The absolute link
 */
export function buildAccessLinkUrl({
    siteUrl,
    locale,
    token
}: {
    readonly siteUrl: string;
    readonly locale: AccessLinkLocale;
    readonly token: string;
}): string {
    const origin = siteUrl.replace(/\/+$/, '');
    return `${origin}/${locale}/estadisticas/#acceso=${encodeURIComponent(token)}`;
}
