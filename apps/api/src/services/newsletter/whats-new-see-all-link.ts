import { trans } from '@repo/i18n';
import { buildPortalUrl, type PortalLocale } from '@repo/portal-routes';

/** Localized "see all What's New" link appended to every What's New edition (HOS-2981). */
export interface WhatsNewSeeAllLink {
    readonly text: string;
    readonly label: string;
    readonly url: string;
}

/**
 * Resolves the "see all What's New" link for a recipient locale.
 *
 * The URL is the shared portal route `accountNews` on the environment site URL.
 * Any locale other than `en` or `pt` falls back to `es`. Returns `undefined`
 * when a string or the site URL is missing so the link is never half-empty.
 *
 * @param input - Receive object.
 * @param input.locale - Recipient locale (as stored on the subscriber).
 * @param input.siteUrl - Public site URL of the environment.
 * @returns The link text, label and URL, or `undefined` when unavailable.
 */
export function resolveWhatsNewSeeAllLink({
    locale,
    siteUrl
}: {
    readonly locale: string;
    readonly siteUrl: string;
}): WhatsNewSeeAllLink | undefined {
    const resolved: PortalLocale = locale === 'en' || locale === 'pt' ? locale : 'es';
    const copy = trans[resolved];
    const text = copy['newsletter.whatsNewSeeAll.text'];
    const label = copy['newsletter.whatsNewSeeAll.link'];
    if (!text || !label || !siteUrl.trim()) return undefined;
    return {
        text,
        label,
        url: buildPortalUrl({
            destination: { kind: 'page', page: 'accountNews' },
            locale: resolved,
            siteUrl
        })
    };
}
