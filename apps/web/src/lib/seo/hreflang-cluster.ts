/**
 * @file hreflang-cluster.ts
 * @description Pure resolution of a page's canonical, robots and hreflang
 * alternates from the locales its content is really translated into (HOS-3081).
 *
 * `SEOHead.astro` renders exactly what this returns. It lives in a `.ts` module
 * so the behaviour is unit-tested for real instead of source-asserted.
 */

import { REGIONAL_LOCALE_TAGS, SUPPORTED_LOCALES, type SupportedLocale } from '@/lib/i18n';

/** One `<link rel="alternate" hreflang href>` tag. */
export interface HreflangAlternate {
    /** Generic locale, regional BCP-47 tag, or `x-default`. */
    readonly hreflang: string;
    /** Absolute URL of that locale variant. */
    readonly href: string;
}

/** Result of {@link resolveHreflangCluster}. */
export interface HreflangCluster {
    /** Canonical URL to emit (the `es` version for an untranslated variant). */
    readonly canonical: string;
    /** Whether the page must be `noindex`. */
    readonly noindex: boolean;
    /** Locales of the cluster the page belongs to (empty when it is out of it). */
    readonly clusterLocales: readonly SupportedLocale[];
    /** hreflang tags to emit, in order: generic, regional, then `x-default`. */
    readonly alternates: readonly HreflangAlternate[];
}

/**
 * Builds the URL of `canonical` in another locale by swapping (or adding) the
 * leading locale segment.
 *
 * @param params.canonical - Absolute canonical URL of the current page.
 * @param params.targetLocale - Locale to point at.
 * @returns The absolute URL of the `targetLocale` variant, with trailing slash.
 */
export function buildLocaleAlternateUrl({
    canonical,
    targetLocale
}: {
    readonly canonical: string;
    readonly targetLocale: SupportedLocale;
}): string {
    const url = new URL(canonical);
    const pathParts = url.pathname.split('/').filter(Boolean);

    if (pathParts.length > 0 && SUPPORTED_LOCALES.includes(pathParts[0] as SupportedLocale)) {
        pathParts[0] = targetLocale;
    } else {
        pathParts.unshift(targetLocale);
    }

    url.pathname = `/${pathParts.join('/')}/`;
    return url.href;
}

/**
 * Resolves canonical, robots and hreflang for a page.
 *
 * - The page locale is translated: canonical and robots are left as given, and
 *   the hreflang cluster lists only the translated locales (a generic tag plus
 *   its regional variant each, HOS-585 G-5) and `x-default` → `es`.
 * - The page locale is NOT translated (an `/en/` or `/pt/` URL serving Spanish
 *   content): `noindex`, canonical to the `es` version, and no hreflang at all.
 * - The page is `noindex` for its own reasons (a thin destination, a search
 *   page): no hreflang either. The sitemap leaves such pages out, so the head
 *   must not announce variants of a page the sitemap does not list.
 * - A cluster of one locale emits no hreflang: there is no alternate to declare.
 *
 * @param params.canonical - Absolute canonical URL of the current page.
 * @param params.locale - Page locale.
 * @param params.translatedLocales - Locales the content is translated into
 *   (defaults to every supported locale: UI-text pages exist in all of them).
 * @param params.noindex - The page's own noindex decision (kept when true).
 * @returns {@link HreflangCluster}
 */
export function resolveHreflangCluster({
    canonical,
    locale,
    translatedLocales = SUPPORTED_LOCALES,
    noindex = false
}: {
    readonly canonical: string;
    readonly locale: SupportedLocale;
    readonly translatedLocales?: readonly SupportedLocale[];
    readonly noindex?: boolean;
}): HreflangCluster {
    const esUrl = buildLocaleAlternateUrl({ canonical, targetLocale: 'es' });
    const isUntranslatedVariant = !translatedLocales.includes(locale);

    if (isUntranslatedVariant) {
        return { canonical: esUrl, noindex: true, clusterLocales: [], alternates: [] };
    }
    if (noindex) {
        return { canonical, noindex, clusterLocales: [], alternates: [] };
    }

    const clusterLocales = SUPPORTED_LOCALES.filter((l) => translatedLocales.includes(l));
    if (clusterLocales.length < 2) {
        return { canonical, noindex, clusterLocales, alternates: [] };
    }

    const urls = clusterLocales.map((l) => ({
        locale: l,
        href: buildLocaleAlternateUrl({ canonical, targetLocale: l })
    }));
    const alternates: HreflangAlternate[] = [
        ...urls.map(({ locale: l, href }) => ({ hreflang: l, href })),
        // Regional variants are ADDED to the generic tags, never replacing them
        // (HOS-585 G-5 / AC-10, spec R-3).
        ...urls.map(({ locale: l, href }) => ({ hreflang: REGIONAL_LOCALE_TAGS[l], href })),
        ...(clusterLocales.includes('es') ? [{ hreflang: 'x-default', href: esUrl }] : [])
    ];

    return { canonical, noindex, clusterLocales, alternates };
}
