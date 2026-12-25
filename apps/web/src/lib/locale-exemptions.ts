/**
 * @file locale-exemptions.ts
 * @description The single answer to "may this URL be moved to another
 * language?" (HOS-3226, section 6.6). The middleware, the pre-paint script and
 * the guest notice all read it, so none of them can fight a route that forces
 * its own language and start a redirect loop.
 *
 * Nothing is listed here: the sets come from the modules that own each rule.
 */

import type { SupportedLocale } from '@/lib/i18n';
import { SPANISH_ONLY_SEGMENTS } from '@/lib/presentacion/spanish-only';
import { AUTH_SEGMENTS, LANGUAGE_NEUTRAL_PREFIXES } from '@/lib/routes';

/** Segments after the locale whose pages exist in one language only. */
const FORCED_SEGMENTS: readonly string[] = SPANISH_ONLY_SEGMENTS;

/** Segments the account language never moves: forced ones plus the auth flow. */
export const ACCOUNT_LOCALE_EXEMPT_SEGMENTS: readonly string[] = [
    ...FORCED_SEGMENTS,
    ...AUTH_SEGMENTS
];

const LOCALIZED_PATH = /^\/(es|en|pt)(?=\/|$|[?#])/;

/** The segment that follows the locale (`/es/auth/signin/` → `auth`). */
function segmentAfterLocale({ path }: { readonly path: string }): string {
    return path.split(/[?#]/, 1)[0]?.split('/')[2] ?? '';
}

/**
 * Whether a URL's language is fixed by the route itself: a language-neutral
 * route, a path with no locale, or a page written in one language only.
 *
 * @param params.path - Path, with or without query and fragment.
 * @returns `true` when no other language of this URL exists.
 */
export function isLanguageForcedPath({ path }: { readonly path: string }): boolean {
    return (
        !LOCALIZED_PATH.test(path) ||
        LANGUAGE_NEUTRAL_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
        FORCED_SEGMENTS.includes(segmentAfterLocale({ path }))
    );
}

/**
 * Whether the account language must leave this URL alone.
 *
 * @param params.path - Path, with or without query and fragment.
 * @returns `true` for forced-language URLs and the whole auth flow.
 */
export function isAccountLocaleExempt({ path }: { readonly path: string }): boolean {
    return (
        isLanguageForcedPath({ path }) ||
        ACCOUNT_LOCALE_EXEMPT_SEGMENTS.includes(segmentAfterLocale({ path }))
    );
}

/**
 * Rewrites an internal path to another language, leaving query and fragment
 * byte for byte (a signed OAuth query must survive). A path whose language is
 * forced comes back unchanged.
 *
 * @param params.path - Internal path, with or without query and fragment.
 * @param params.locale - The language to place in the first segment.
 * @returns The path in `locale`.
 */
export function localizePath({
    path,
    locale
}: {
    readonly path: string;
    readonly locale: SupportedLocale;
}): string {
    if (isLanguageForcedPath({ path })) return path;
    return path.replace(LOCALIZED_PATH, `/${locale}`);
}
