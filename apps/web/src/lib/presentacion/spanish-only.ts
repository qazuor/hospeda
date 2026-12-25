/**
 * @file spanish-only.ts
 * @description HOS-3172 (owner decision, 2026-12-20): the `/presentacion/*`
 * pages are sales material that sellers use with Spanish-speaking clients, so
 * they exist only in Spanish.
 *
 * - `/en/presentacion/*` and `/pt/presentacion/*` answer 301 to the same path
 *   under `/es/`. The middleware does it through `resolveLegacyRedirectTarget`
 *   (`@/lib/legacy-redirects`), so a slashless URL or a retired venue
 *   alias under `/pt/presentacion/` still resolves in one hop and the query
 *   string is kept with the same `no-store` rule as every other alias.
 * - Each page passes {@link PRESENTATION_TRANSLATED_LOCALES} to `SEOHead`, so
 *   it announces no hreflang/x-default and its canonical is the `/es/` URL,
 *   whatever its `noindex` flag says.
 *
 * Session-blind: a pure string transform, it never reads the visitor.
 */

import type { SupportedLocale } from '@/lib/i18n';

/** The only locale the presentation pages are written in. */
export const PRESENTATION_TRANSLATED_LOCALES: readonly SupportedLocale[] = ['es'];

/**
 * Segments after the locale whose pages exist only in Spanish. The language
 * redirects (HOS-3226) read this list through `@/lib/locale-exemptions`.
 */
export const SPANISH_ONLY_SEGMENTS = ['presentacion'] as const;

/** `/en/presentacion/...` or `/pt/presentacion/...`, with the tail captured. */
const NON_SPANISH_PRESENTATION_PATH = new RegExp(
    `^/(?:en|pt)(/(?:${SPANISH_ONLY_SEGMENTS.join('|')})(?:/.*)?)$`
);

/**
 * Resolves an `/en/` or `/pt/` presentation path to its `/es/` twin.
 *
 * @param params.path - Request path (or an already-resolved alias target),
 *   trailing slash included, no query string.
 * @returns The same path under `/es/`, or `undefined` when `path` is not a
 *   non-Spanish presentation path.
 */
export function resolveSpanishOnlyPresentationPath({
    path
}: {
    readonly path: string;
}): string | undefined {
    const match = path.match(NON_SPANISH_PRESENTATION_PATH);
    if (!match) return undefined;
    return `/es${match[1]}`;
}
