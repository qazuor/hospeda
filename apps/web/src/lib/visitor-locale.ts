/**
 * @file visitor-locale.ts
 * @description Works out the language of a visitor when no account decides it
 * (HOS-3226, section 6.2): the last switcher choice, then the browser.
 */

import { matchAcceptLanguage } from '@repo/i18n/web';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type SupportedLocale } from '@/lib/i18n';
import { parsePreferredLocaleCookie, readPreferredLocale } from '@/lib/locale-preference';

/** The supported locale a language list asks for, or `null` when none matches. */
function matchSupportedLocale({
    header
}: {
    readonly header: string | null;
}): SupportedLocale | null {
    const { locale, matched } = matchAcceptLanguage({
        header,
        supportedLocales: SUPPORTED_LOCALES,
        defaultLocale: DEFAULT_LOCALE
    });
    return matched ? (locale as SupportedLocale) : null;
}

/**
 * Resolves the language of a request to `/`: the `preferred_locale` cookie,
 * then `Accept-Language`, then the default locale.
 *
 * @param params.cookieHeader - Raw `Cookie` request header.
 * @param params.acceptLanguage - Raw `Accept-Language` request header.
 * @returns The locale to send the visitor to.
 */
export function resolveRequestLocale({
    cookieHeader,
    acceptLanguage
}: {
    readonly cookieHeader: string | null;
    readonly acceptLanguage: string | null;
}): SupportedLocale {
    return (
        parsePreferredLocaleCookie({ cookieHeader }) ??
        matchSupportedLocale({ header: acceptLanguage }) ??
        DEFAULT_LOCALE
    );
}

/**
 * The first supported language in `navigator.languages`.
 *
 * @returns The locale, or `null` when the browser asks for none we have.
 */
export function detectBrowserLocale(): SupportedLocale | null {
    if (typeof navigator === 'undefined') return null;
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    return matchSupportedLocale({ header: languages.filter(Boolean).join(',') });
}

/**
 * The visitor's own language in the browser: the switcher choice, then the
 * browser's list.
 *
 * @returns The locale, or `null` when neither says anything we support.
 */
export function detectVisitorLocale(): SupportedLocale | null {
    return readPreferredLocale() ?? detectBrowserLocale();
}
