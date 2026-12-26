/**
 * Locale resolution for the admin app.
 *
 * `Accept-Language` parsing (the pure matching logic) is canonically
 * implemented once, in `@repo/i18n`'s `matchAcceptLanguage`, so the admin,
 * the API, and any future consumer never re-derive it independently
 * (HOS-617). This module keeps the pure admin wrapper for matching a header.
 *
 * HOS-2766 removed the `fetchPreferredLocale` server function: its only caller,
 * the admin guard (`_authed.tsx`), used it to pick the locale of the web-app
 * redirects it built, and every guard redirect now stays inside the admin.
 *
 * @module locale
 */

import { matchAcceptLanguage } from '@repo/i18n';

/**
 * Arguments for {@link pickLocaleFromAcceptLanguage}.
 */
export interface PickLocaleFromAcceptLanguageArgs {
    readonly header: string | null | undefined;
    readonly supportedLocales: readonly string[];
    readonly defaultLocale: string;
}

/**
 * Result returned by {@link pickLocaleFromAcceptLanguage}.
 */
export interface PickLocaleResult {
    readonly locale: string;
}

/**
 * Pure function. Parses an `Accept-Language` header and returns the first
 * supported locale, or the default locale when nothing matches.
 *
 * Thin wrapper over `@repo/i18n`'s `matchAcceptLanguage` — kept as its own
 * export (rather than inlining the import at every call site) so this
 * module's existing consumers and tests are unaffected by where the
 * underlying parsing logic lives.
 *
 * - Q-values are honored (`en;q=0.9,es;q=0.8` ranks `en` first).
 * - Region tags fall back to their primary tag (`pt-BR` matches `pt`).
 * - Empty, missing, or malformed headers fall back to `defaultLocale`.
 *
 * @param args - Arguments object (RO-RO).
 * @returns Object containing the resolved locale.
 */
export const pickLocaleFromAcceptLanguage = (
    args: PickLocaleFromAcceptLanguageArgs
): PickLocaleResult => {
    const { locale } = matchAcceptLanguage(args);
    return { locale };
};
