/**
 * @file locale-preference.ts
 * @description The places the web app remembers a language outside the URL
 * (HOS-3226, section 6.5).
 *
 * - **`preferred_locale` cookie**: the last language chosen in the switcher, or
 *   applied from an account. First party, `SameSite=Lax`, one year. The server
 *   reads it on `/` only; it never varies a URL that names its language.
 * - **`localStorage.accountLocale`**: the language saved on the signed-in
 *   account. It exists ONLY while signed in, and `AccountLocaleRedirectScript`
 *   reads it before first paint. Every sign-out path and every confirmed
 *   signed-out `/auth/me` answer removes it; a network error never does.
 * - **`localStorage.guestLocaleChoice`**: a language a GUEST picked (switcher or
 *   accepted notice). The cookie also holds languages applied from an account,
 *   so only this key may be saved on an account that has none. Applying any
 *   account language removes it.
 *
 * This module imports no translation catalog, so the auth cache can use it.
 */

import type { SupportedLocale } from '@/lib/i18n';

/** Name of the cookie holding the visitor's last language choice. */
export const PREFERRED_LOCALE_COOKIE = 'preferred_locale' as const;

/** `localStorage` key holding the signed-in account's language. */
export const ACCOUNT_LOCALE_KEY = 'accountLocale' as const;

/** `localStorage` key holding the language a guest explicitly picked. */
export const GUEST_LOCALE_CHOICE_KEY = 'guestLocaleChoice' as const;

/** One year, in seconds. */
const PREFERRED_LOCALE_MAX_AGE = 31_536_000;

/** Pinned to `SUPPORTED_LOCALES` by `locale-preference.test.ts`. */
const LOCALE_PATTERN = /^(?:es|en|pt)$/;

/**
 * Narrows an arbitrary value to a supported locale. Positional because a type
 * predicate cannot reference a destructured parameter.
 *
 * @param value - Any value (cookie, storage or API payload).
 * @returns `true` for `es`, `en` or `pt`.
 */
export function isLocaleValue(value: unknown): value is SupportedLocale {
    return typeof value === 'string' && LOCALE_PATTERN.test(value);
}

/**
 * Reads the `preferred_locale` cookie out of a `Cookie` header (or
 * `document.cookie`, which has the same syntax).
 *
 * @param params.cookieHeader - The raw cookie string, or `null`.
 * @returns The locale, or `null` when absent or not supported.
 */
export function parsePreferredLocaleCookie({
    cookieHeader
}: {
    readonly cookieHeader: string | null;
}): SupportedLocale | null {
    for (const pair of (cookieHeader ?? '').split(';')) {
        const separator = pair.indexOf('=');
        if (separator === -1 || pair.slice(0, separator).trim() !== PREFERRED_LOCALE_COOKIE) {
            continue;
        }
        const value = pair.slice(separator + 1).trim();
        if (isLocaleValue(value)) return value;
    }
    return null;
}

/**
 * Reads the visitor's last language choice in the browser.
 *
 * @returns The locale, or `null` when the visitor never chose one.
 */
export function readPreferredLocale(): SupportedLocale | null {
    if (typeof document === 'undefined') return null;
    try {
        return parsePreferredLocaleCookie({ cookieHeader: document.cookie });
    } catch {
        return null;
    }
}

/**
 * Remembers a language choice in the `preferred_locale` cookie.
 *
 * @param params.locale - The language to remember.
 */
export function rememberPreferredLocale({ locale }: { readonly locale: SupportedLocale }): void {
    if (typeof document === 'undefined') return;
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    try {
        // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not available in every supported browser
        document.cookie = `${PREFERRED_LOCALE_COOKIE}=${locale}; Path=/; Max-Age=${PREFERRED_LOCALE_MAX_AGE}; SameSite=Lax${secure}`;
    } catch {
        // Cookies may be blocked; the URL still carries the language.
    }
}

/**
 * Remembers a language the GUEST picked: in the cookie, and as an explicit
 * choice that the next sign-in may save on an account with no language.
 *
 * @param params.locale - The language the guest picked.
 */
export function rememberGuestLocaleChoice({ locale }: { readonly locale: SupportedLocale }): void {
    rememberPreferredLocale({ locale });
    try {
        localStorage.setItem(GUEST_LOCALE_CHOICE_KEY, locale);
    } catch {
        // Storage may be blocked; the sign-in then falls back to the browser.
    }
}

/**
 * Reads the language a guest picked in this browser.
 *
 * @returns The locale, or `null` when nobody picked one since the last account.
 */
export function readGuestLocaleChoice(): SupportedLocale | null {
    try {
        const stored = localStorage.getItem(GUEST_LOCALE_CHOICE_KEY);
        return isLocaleValue(stored) ? stored : null;
    } catch {
        return null;
    }
}

/**
 * Reads the signed-in account's language.
 *
 * @returns The locale, or `null` when signed out or nothing is saved.
 */
export function readAccountLocale(): SupportedLocale | null {
    try {
        const stored = localStorage.getItem(ACCOUNT_LOCALE_KEY);
        return isLocaleValue(stored) ? stored : null;
    } catch {
        return null;
    }
}

/**
 * Stores the signed-in account's language without touching the cookie. The
 * guest choice ends here: it must not reach the next account.
 *
 * @param params.locale - The language saved on the account.
 */
export function storeAccountLocale({ locale }: { readonly locale: SupportedLocale }): void {
    try {
        localStorage.setItem(ACCOUNT_LOCALE_KEY, locale);
        localStorage.removeItem(GUEST_LOCALE_CHOICE_KEY);
    } catch {
        // Storage may be blocked; the server still redirects account pages.
    }
}

/** Removes the account language. Called by every sign-out path. */
export function clearAccountLocale(): void {
    try {
        localStorage.removeItem(ACCOUNT_LOCALE_KEY);
    } catch {
        // Storage may be blocked; signing out must continue.
    }
}

/**
 * Applies an account language to both stores: the account key, and the cookie
 * that keeps the language after signing out.
 *
 * @param params.locale - The language of the signed-in account.
 */
export function rememberAccountLocale({ locale }: { readonly locale: SupportedLocale }): void {
    storeAccountLocale({ locale });
    rememberPreferredLocale({ locale });
}
