/**
 * @file seo.ts
 * @description Helpers for resolving locale-aware SEO metadata.
 */

import type { SupportedLocale } from './i18n';

/**
 * Locale the stored SEO overrides are authored in (the platform default).
 *
 * Exported since HOS-792: the host editor previews the value that will be
 * published when a field is left empty, and that preview has to be computed
 * for THIS locale regardless of which language the host is editing in — the
 * override only ever applies here (see {@link pickLocalizedSeo}). Re-declaring
 * `'es'` at the call site would be a second definition of the same fact.
 */
export const SEO_SOURCE_LOCALE: SupportedLocale = 'es';

/**
 * Preposition (per locale) used to introduce a trailing city/location in an
 * authored SEO title (e.g. "... cerca del río {preposition} {city}"). The
 * template bug only ever produced Spanish overrides, so only the
 * `SEO_SOURCE_LOCALE` entry is consulted: the translated `seoI18n` overrides
 * (HOS-3170) are written by hand, and stripping a trailing English "in"
 * ("... where to check in") would damage them. The map documents intent per
 * locale rather than hardcoding the Spanish word inline (BETA-163).
 */
const TRAILING_LOCATION_PREPOSITION: Record<SupportedLocale, string> = {
    es: 'en',
    en: 'in',
    pt: 'em'
};

/**
 * Strips a dangling trailing preposition left over when a stored SEO title
 * was authored with a "... {preposition} {city}" template and the city ended
 * up empty/undefined (BETA-163: e.g. "... río Uruguay en" instead of
 * "... río Uruguay en Colón"). Only removes the preposition when it is the
 * very last word, so unrelated content is left untouched.
 *
 * @param title - Stored SEO title text (source-locale).
 * @returns The title with any dangling trailing preposition removed.
 */
function stripDanglingLocationPreposition(title: string): string {
    const preposition = TRAILING_LOCATION_PREPOSITION[SEO_SOURCE_LOCALE];
    const danglingPrepositionPattern = new RegExp(`\\s+${preposition}$`, 'i');
    return title.replace(danglingPrepositionPattern, '').trimEnd();
}

/**
 * Picks a stored SEO override (title or description) for the page locale,
 * falling back to a localized value otherwise.
 *
 * `stored` is the Spanish override (`seo.title` / `seo.description`) and is
 * only ever used on the source locale (`es`). `localizedStored` is the
 * override for the page's own locale (`seoI18n.<locale>`, HOS-3170) and is
 * only ever used on `en` / `pt`. On those locales a missing translated
 * override falls back to the localized `fallback`, never to the Spanish
 * `stored` value: a Spanish `<title>` on a Portuguese page is the bug this
 * guards against.
 *
 * @param stored - Spanish SEO override, or nullish/empty.
 * @param localizedStored - Override authored for `locale` (en/pt), or nullish/empty.
 *   Ignored on the source locale.
 * @param fallback - Localized fallback used when the locale has no override.
 * @param locale - Current page locale.
 * @returns The override for `locale` when there is one, otherwise the fallback.
 */
export function pickLocalizedSeo({
    stored,
    localizedStored,
    fallback,
    locale
}: {
    readonly stored: string | null | undefined;
    readonly localizedStored?: string | null;
    readonly fallback: string;
    readonly locale: SupportedLocale;
}): string {
    if (locale === SEO_SOURCE_LOCALE) {
        return stored ? stripDanglingLocationPreposition(stored) : fallback;
    }
    return localizedStored || fallback;
}

/** A title/description pair as the web reads it from an API payload. */
export interface SeoOverride {
    readonly title?: string;
    readonly description?: string;
}

/** Normalizes one untyped `{ title, description }` payload object. */
function readSeoOverride(raw: unknown): SeoOverride {
    if (raw === null || typeof raw !== 'object') return {};
    const { title, description } = raw as Readonly<Record<string, unknown>>;
    return {
        ...(typeof title === 'string' && title.trim() ? { title } : {}),
        ...(typeof description === 'string' && description.trim() ? { description } : {})
    };
}

/**
 * Resolves the SEO override that applies to one locale (HOS-3170).
 *
 * Spanish reads the plain `seo` column, as it always has: it is the single
 * Spanish source that editors (and content migrations) write. `en` and `pt`
 * read ONLY their own `seoI18n` entry. They never read `seo`, so a locale
 * without a translated override gets `{}` and the caller falls back to the
 * title and description it generates in that locale.
 *
 * @param input.locale - Page locale.
 * @param input.seo - Raw `seo` payload (Spanish override).
 * @param input.seoI18n - Raw `seoI18n` payload (`{ en?, pt? }`).
 * @returns The non-empty title/description override for `locale`.
 */
export function resolveSeoOverride({
    locale,
    seo,
    seoI18n
}: {
    readonly locale: SupportedLocale;
    readonly seo?: unknown;
    readonly seoI18n?: unknown;
}): SeoOverride {
    if (locale === SEO_SOURCE_LOCALE) return readSeoOverride(seo);
    if (seoI18n === null || typeof seoI18n !== 'object') return {};
    return readSeoOverride((seoI18n as Readonly<Record<string, unknown>>)[locale]);
}

/**
 * Resolves the meta description of an entity page without ever showing
 * Spanish text on a page in another language (HOS-3212).
 *
 * The content summary resolves through a cross-locale fallback, so on `/en/`
 * and `/pt/` an untranslated entity hands the page its Spanish summary.
 * `summaryLang` is the marker the page already computes for that block
 * (`resolveBlockLangs(...).summary`): it is set only when the summary shown is
 * not in the page language. Language is never guessed from the text.
 *
 * Order on `en` / `pt`: the locale's own SEO override, then the summary only
 * when it is really in that locale, then `generated` (an i18n template built
 * from the entity's facts, like the title). Spanish keeps its order: the
 * stored override, then the summary, then `generated`.
 *
 * @param params.locale - Page locale.
 * @param params.stored - Spanish SEO override, or nullish/empty. Only read on `es`.
 * @param params.localizedStored - Override for `locale` (en/pt). Ignored on `es`.
 * @param params.summary - Summary as the page resolved it for `locale`.
 * @param params.summaryLang - Set when `summary` is not in the page language.
 * @param params.generated - Description generated in the page language.
 * @returns The description to publish.
 */
export function resolveSeoDescription({
    locale,
    stored,
    localizedStored,
    summary,
    summaryLang,
    generated
}: {
    readonly locale: SupportedLocale;
    readonly stored?: string | null;
    readonly localizedStored?: string | null;
    readonly summary?: string | null;
    readonly summaryLang?: string;
    readonly generated: string;
}): string {
    const usableSummary = (summary ?? '').trim();
    if (locale === SEO_SOURCE_LOCALE) {
        return pickLocalizedSeo({
            stored,
            fallback: usableSummary || generated,
            locale
        });
    }
    if (localizedStored) return localizedStored;
    return usableSummary && !summaryLang ? usableSummary : generated;
}
