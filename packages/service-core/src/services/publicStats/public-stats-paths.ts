/**
 * @file public-stats-paths.ts
 * @description Allowlist for the per-page breakdown of the detailed stats mode
 * (HOS-3217 F2). Umami's `path` rows are raw URLs, and its history predates the
 * analytics URL sanitizer, so they can name private routes (account, guest and
 * group links, auth and confirmation pages), carry a token in a segment or an
 * email in a query. The detailed mode is shown to an external prospect, so only
 * a closed list of PUBLIC sections survives and everything else is dropped, not
 * bucketed as "other" with the path visible.
 *
 * The list mirrors the public content routes of `apps/web/src/pages/[lang]/`;
 * a section is added here on purpose, never by default.
 */

/** First segment (after the locale) of every public section that may be listed. */
export const PUBLIC_STATS_PUBLIC_SECTIONS: ReadonlySet<string> = new Set([
    'alojamientos',
    'comer-y-salir',
    'experiencias',
    'destinos',
    'eventos',
    'publicaciones',
    'autores',
    'beneficios',
    'promociones',
    'partners',
    'planes',
    'nosotros',
    'preguntas-frecuentes',
    'funcionalidades',
    'integraciones',
    'contacto',
    'colaborar',
    'sumate',
    'publicar',
    'publicar-experiencia',
    'publicar-restaurante'
]);

const LOCALES: ReadonlySet<string> = new Set(['es', 'en', 'pt']);
/** A public slug or id segment: letters, digits and a few separators. No `@`, no `%40`. */
const SAFE_SEGMENT = /^[A-Za-z0-9._~-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_HEX = /^[0-9a-f]{24,}$/i;

/**
 * True when a path segment looks like a credential rather than a slug: a UUID, a
 * long hex run, or a long hyphen-free mix of letters and digits (base64url-like).
 * Real slugs are lowercase words joined by hyphens, which none of these match.
 *
 * @param input.segment - One path segment
 */
export function looksLikeToken({ segment }: { readonly segment: string }): boolean {
    if (UUID.test(segment) || LONG_HEX.test(segment)) return true;
    if (segment.length >= 20 && !segment.includes('-')) {
        return /[A-Za-z]/.test(segment) && /\d/.test(segment);
    }
    if (
        segment.length >= 20 &&
        /[A-Z]/.test(segment) &&
        /[a-z]/.test(segment) &&
        /\d/.test(segment)
    ) {
        return true;
    }
    return false;
}

/**
 * Reduces one raw Umami path to its publishable form, or null when it must not
 * be shown. The query string and fragment are stripped first (an email or token
 * there never survives), the locale prefix is required, the section must be on
 * the allowlist and no segment may look like a token or carry unsafe characters.
 *
 * @param input.path - Raw path as Umami reports it
 * @returns The path without query or fragment, or null
 */
export function toPublicStatsPath({ path }: { readonly path: string }): string | null {
    const bare = path.split('#')[0]?.split('?')[0] ?? '';
    if (!bare.startsWith('/')) return null;
    const segments = bare.split('/').filter((s) => s !== '');
    const [locale, section, ...rest] = segments;
    if (locale === undefined) return null;
    if (!LOCALES.has(locale)) return null;
    // The home page of a locale: `/es/`.
    if (section === undefined) return `/${locale}/`;
    if (!PUBLIC_STATS_PUBLIC_SECTIONS.has(section)) return null;
    for (const segment of rest) {
        if (!SAFE_SEGMENT.test(segment) || looksLikeToken({ segment })) return null;
    }
    return `/${[locale, section, ...rest].join('/')}/`;
}

/**
 * Keeps the publishable rows of a path breakdown, merging rows that collapse to
 * the same path once the query is stripped. Runs BEFORE any limit, so a private
 * path that ranks first never shrinks the public list.
 *
 * @param input.rows - Raw path rows
 */
export function sanitizePathRows({
    rows
}: {
    readonly rows: readonly { readonly key: string; readonly value: number }[];
}): { key: string; value: number }[] {
    const merged = new Map<string, number>();
    for (const row of rows) {
        const path = toPublicStatsPath({ path: row.key });
        if (path !== null) merged.set(path, (merged.get(path) ?? 0) + row.value);
    }
    return [...merged.entries()].map(([key, value]) => ({ key, value }));
}
