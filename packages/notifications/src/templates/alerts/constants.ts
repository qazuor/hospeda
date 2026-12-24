/**
 * Shared helpers for the alerts & offers daily digest email templates
 * (SPEC-286 T-009, HOS-3203).
 *
 * The site base URL is not a constant here: it is injected by the caller
 * (`EmailAlertChannelDeps.siteUrl`, from `HOSPEDA_SITE_URL`), like every other
 * multi-link template in this package.
 *
 * @module templates/alerts/constants
 */

/**
 * Builds an absolute link on the public site, in the recipient's locale.
 *
 * @param input - The site base URL, the locale prefix and the path under it.
 * @returns `<siteUrl>/<locale>/<path>` with no doubled slashes.
 */
export function buildAlertDigestLink(input: {
    readonly siteUrl: string;
    readonly locale: string;
    readonly path: string;
}): string {
    const base = input.siteUrl.replace(/\/+$/, '');
    const path = input.path.replace(/^\/+/, '');
    return `${base}/${input.locale}/${path}`;
}
